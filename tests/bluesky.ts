import { createHash, createPublicKey, randomBytes, verify, type webcrypto } from "node:crypto"
import { once } from "node:events"
import { createServer, type IncomingMessage, type ServerResponse } from "node:http"
import type { AddressInfo } from "node:net"

/** Somebody with an account at the fake Bluesky. */
export interface Somebody {
  did: string
  handle: string
  /** A handle they had before, which still leads to them. */
  formerly?: string
  name?: string
  avatar?: string
  labels?: { src: string; val: string; neg?: boolean }[]
  /** The DIDs of whom they follow, the newest first. It does not matter whether the fake knows those. */
  follows?: string[]
  /** The DIDs of whom they block. */
  blocks?: string[]
  /** Why Bluesky shows them to nobody any more. */
  gone?: "AccountTakedown" | "AccountDeactivated" | "deleted"
  /** The server that their DID names as their home. This one, unless it says otherwise. */
  home?: string
}

const random = () => randomBytes(16).toString("base64url")
const sha256 = (text: string) => createHash("sha256").update(text).digest("base64url")
const decode = (part: string) => JSON.parse(Buffer.from(part, "base64url").toString())

/** Something the real one refuses as well. */
class Refused extends Error {
  readonly why: string
  constructor(error: string, why = "") {
    super(error)
    this.why = why
  }
}
const demand = (fine: unknown, error: string, why?: string): void => {
  if (!fine) throw new Refused(error, why)
}

/**
 * One small server that plays all the parts of Bluesky: the directory of DIDs, the lookup of handles,
 * somebody's home, the page where they press "Authorize", and what anybody can ask about anybody. There
 * are no passwords, and on that page everybody can be anybody. The server uses it if BLUESKY_API leads there.
 */
export async function startBluesky(people: Somebody[] = [], port = 0) {
  type Request = { params: URLSearchParams; key: string }
  const requests = new Map<string, Request>()
  const codes = new Map<string, Request & { did: string }>()
  const proofs = new Set<string>()
  const nonce = random()
  const fake = {
    url: "",
    people,
    /** The public keys of sites that have one, by client_id. */
    apps: new Map<string, { keys: (webcrypto.JsonWebKey & { kid?: string })[] }>(),
    /** Lies to tell about who has answered, and for whom. */
    issuer: null as string | null,
    subject: null as string | null,
    /** Whatever it has been asked for, in order. */
    log: [] as string[],
    revoked: [] as string[],
    /** Asked before each reply to what is in the log. It can take its time, and can return a status to fail with. */
    trouble: null as ((what: string) => number | undefined | Promise<number | undefined>) | null,

    /** Presses a button on the page at this address, and returns the address that the browser is sent to. */
    decide(address: string, choice: string | "deny"): string {
      const uri = new URL(address).searchParams.get("request_uri") ?? ""
      const request = requests.get(uri)
      if (!request) throw new Error("This sign-in is over")
      requests.delete(uri)
      const back = new URL(request.params.get("redirect_uri")!)
      back.searchParams.set("iss", fake.issuer ?? fake.url)
      back.searchParams.set("state", request.params.get("state")!)
      if (choice === "deny") {
        back.searchParams.set("error", "access_denied")
        back.searchParams.set("error_description", "The user rejected the request")
      } else {
        const code = `cod-${random()}`
        codes.set(code, { ...request, did: choice })
        back.searchParams.set("code", code)
      }
      return back.href
    },
    async close(): Promise<void> {
      server.closeAllConnections()
      server.close()
      await once(server, "close")
    },
  }

  /** Checks the proof that comes with every request of a site, and says which key made it. */
  function keyOf(req: IncomingMessage): string {
    const [head, body, signature] = String(req.headers.dpop ?? "").split(".") as [string, string, string]
    demand(signature, "invalid_dpop_proof")
    const { typ, alg, jwk } = decode(head)
    const claims = decode(body)
    demand(claims.nonce === nonce, "use_dpop_nonce")
    demand(
      typ === "dpop+jwt" && alg === "ES256" && !jwk.d && isSigned(head, body, signature, jwk),
      "invalid_dpop_proof",
    )
    demand(claims.htm === req.method && claims.htu === fake.url + req.url, "invalid_dpop_proof")
    demand(Math.abs(Date.now() / 1000 - claims.iat) < 60 && !proofs.has(claims.jti), "invalid_dpop_proof")
    proofs.add(claims.jti)
    return sha256(JSON.stringify({ crv: jwk.crv, kty: jwk.kty, x: jwk.x, y: jwk.y }))
  }

  /** A site that has published a key must sign for itself. */
  function checkSite(params: URLSearchParams): void {
    const id = params.get("client_id") ?? ""
    const app = fake.apps.get(id)
    demand(app || id.startsWith("http://localhost"), "invalid_client")
    if (!app) return
    const [head, body, signature] = (params.get("client_assertion") ?? "").split(".") as [string, string, string]
    demand(signature, "invalid_client")
    const jwk = app.keys.find((each) => each.kid === decode(head).kid)
    demand(jwk && isSigned(head, body, signature, jwk), "invalid_client")
    const claims = decode(body)
    demand(claims.iss === id && claims.sub === id && claims.aud === fake.url, "invalid_client")
  }

  const find = (did: string | null) => fake.people.find((each) => each.did === did)
  const isHere = (did: string) => !find(did)?.gone
  const blocks = (one: string, other: string) => find(one)?.blocks?.includes(other)
  /** Bluesky makes up nothing about people it does not know, but a test need not describe everybody. */
  const profile = (did: string) => {
    const { handle = `${did.slice(-6)}.test`, name, avatar, labels = [], follows = [] } = find(did) ?? {}
    return { did, handle, displayName: name, avatar, labels, followsCount: follows.length }
  }

  /** What anybody can ask about anybody. */
  function lookUp(method: string, params: URLSearchParams): unknown {
    const actor = params.get("actor") ?? ""
    const somebody = find(actor)
    switch (method) {
      case "getProfiles":
        return {
          profiles: params
            .getAll("actors")
            .filter((did) => find(did) && isHere(did))
            .map(profile),
        }
      case "getProfile":
        demand(somebody && somebody.gone !== "deleted", "InvalidRequest", "Profile not found")
        demand(!somebody!.gone, String(somebody!.gone), "Account is not there right now")
        return profile(actor)
      case "getFollows": {
        demand(somebody && isHere(actor), "InvalidRequest", "Actor not found")
        const { follows = [] } = somebody!
        const [from, limit] = [Number(params.get("cursor") ?? 0), Number(params.get("limit") ?? 50)]
        const end = from + limit
        // First it takes a page, and then it leaves people out. So a page can be short, or even empty.
        const page = follows.slice(from, end).filter((did) => isHere(did) && !blocks(actor, did) && !blocks(did, actor))
        return {
          subject: profile(actor),
          follows: page.map(profile),
          ...(end < follows.length && { cursor: String(end) }),
        }
      }
      case "getRelationships":
        return {
          actor,
          relationships: params.getAll("others").map((did) => ({
            did,
            ...(somebody?.follows?.includes(did) && { following: `at://${actor}/app.bsky.graph.follow/1` }),
            ...(find(did)?.follows?.includes(actor) && { followedBy: `at://${did}/app.bsky.graph.follow/1` }),
            ...(blocks(actor, did) && { blocking: `at://${actor}/app.bsky.graph.block/1` }),
            ...(blocks(did, actor) && { blockedBy: `at://${did}/app.bsky.graph.block/1` }),
          })),
        }
    }
    throw new Refused("MethodNotImplemented")
  }

  async function answer(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const { pathname, searchParams } = new URL(req.url!, fake.url)
    const json = (status: number, body: unknown) =>
      void res
        .writeHead(status, { "Content-Type": "application/json", "DPoP-Nonce": nonce })
        .end(JSON.stringify(body, null, 1))
    const note = async (what: string) => {
      fake.log.push(what)
      const status = await fake.trouble?.(what)
      if (status) json(status, { error: "InternalServerError", message: "Something is broken" })
      return status !== undefined
    }
    let text = ""
    for await (const chunk of req) text += chunk
    const params = new URLSearchParams(text)

    const [, method] = pathname.match(/^\/xrpc\/app\.bsky\.\w+\.(\w+)$/) ?? []
    if (method) {
      const { actor, actors, cursor } = Object.fromEntries(searchParams)
      const about = actors ? `${searchParams.getAll("actors").length} people` : actor
      if (await note([method, about, cursor].filter(Boolean).join(" "))) return
      return json(200, lookUp(method, searchParams))
    }

    switch (`${req.method} ${pathname}`) {
      case "GET /xrpc/com.atproto.identity.resolveHandle": {
        const handle = searchParams.get("handle")!
        const person = fake.people.find((each) => [each.handle, each.formerly].includes(handle))
        demand(person, "InvalidRequest", "Unable to resolve handle")
        return json(200, { did: person!.did })
      }
      case "GET /.well-known/oauth-protected-resource":
        if (await note("directions")) return
        return json(200, { resource: fake.url, authorization_servers: [fake.url] })
      case "GET /.well-known/oauth-authorization-server":
        return json(200, {
          issuer: fake.url,
          authorization_endpoint: `${fake.url}/oauth/authorize`,
          token_endpoint: `${fake.url}/oauth/token`,
          revocation_endpoint: `${fake.url}/oauth/revoke`,
          pushed_authorization_request_endpoint: `${fake.url}/oauth/par`,
          require_pushed_authorization_requests: true,
          scopes_supported: ["atproto"],
          response_types_supported: ["code"],
          response_modes_supported: ["query"],
          grant_types_supported: ["authorization_code", "refresh_token"],
          code_challenge_methods_supported: ["S256"],
          token_endpoint_auth_methods_supported: ["none", "private_key_jwt"],
          token_endpoint_auth_signing_alg_values_supported: ["ES256"],
          dpop_signing_alg_values_supported: ["ES256"],
          authorization_response_iss_parameter_supported: true,
          client_id_metadata_document_supported: true,
        })
      case "POST /oauth/par": {
        const key = keyOf(req)
        checkSite(params)
        demand(params.get("code_challenge_method") === "S256" && params.get("code_challenge"), "invalid_request")
        demand(params.get("scope") === "atproto" && params.get("state"), "invalid_request")
        if (await note(`par hint=${params.get("login_hint")} prompt=${params.get("prompt")}`)) return
        const uri = `urn:ietf:params:oauth:request_uri:req-${random()}`
        requests.set(uri, { params, key })
        return json(201, { request_uri: uri, expires_in: 300 })
      }
      case "GET /oauth/authorize": {
        const request = requests.get(searchParams.get("request_uri") ?? "")
        if (!request) return void res.writeHead(400).end("This sign-in is over. Start again.")
        const hint = request.params.get("login_hint")
        const choices = fake.people.filter(({ did, handle }) => !hint || hint === did || hint === handle)
        const button = (value: string, label: string) =>
          `<p><button name="choice" value="${value}">${label}</button></p>`
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(
          `<!doctype html><meta name="viewport" content="width=device-width"><title>Authorize</title>
          <h1>A fake Bluesky</h1><form method="post">${button("deny", "Deny access")}
          ${choices.map(({ did, handle }) => button(did, `Authorize as ${handle}`)).join("")}</form>`,
        )
        return
      }
      case "POST /oauth/authorize":
        res.writeHead(303, { Location: fake.decide(fake.url + req.url, params.get("choice") ?? "deny") }).end()
        return
      case "POST /oauth/token": {
        const key = keyOf(req)
        checkSite(params)
        if (await note("token")) return
        const code = codes.get(params.get("code") ?? "")
        codes.delete(params.get("code") ?? "")
        demand(params.get("grant_type") === "authorization_code" && code?.key === key, "invalid_grant")
        demand(sha256(params.get("code_verifier") ?? "") === code!.params.get("code_challenge"), "invalid_grant")
        for (const name of ["client_id", "redirect_uri"])
          demand(params.get(name) === code!.params.get(name), "invalid_grant")
        return json(200, {
          access_token: `tok-${random()}`,
          token_type: "DPoP",
          scope: "atproto",
          expires_in: 3600,
          sub: fake.subject ?? code!.did,
        })
      }
      case "POST /oauth/revoke":
        keyOf(req)
        fake.revoked.push(params.get("token") ?? "")
        return json(200, {})
    }

    // Whatever is left is the directory, where every DID has a page.
    const person = find(decodeURIComponent(pathname.slice(1)))
    if (!person) return json(404, { message: "Not found" })
    json(200, {
      "@context": ["https://www.w3.org/ns/did/v1"],
      id: person.did,
      alsoKnownAs: [`at://${person.handle}`],
      verificationMethod: [],
      service: [{ id: "#atproto_pds", type: "AtprotoPersonalDataServer", serviceEndpoint: person.home ?? fake.url }],
    })
  }

  const server = createServer((req, res) => {
    answer(req, res).catch((error) => {
      const known = error instanceof Refused
      if (!known) console.error("The fake Bluesky:", error)
      if (res.headersSent) return res.end()
      res.writeHead(known ? 400 : 500, { "Content-Type": "application/json", "DPoP-Nonce": nonce })
      res.end(JSON.stringify(known ? { error: error.message, message: error.why } : { error: "InternalServerError" }))
    })
  })
  // Where there is no IPv6, as in many containers, "localhost" would be a place to listen where nobody looks.
  server.listen(port, "127.0.0.1")
  await once(server, "listening")
  // To a browser, "localhost" and "127.0.0.1" are two different sites, just as the real two are.
  fake.url = `http://localhost:${(server.address() as AddressInfo).port}`
  return fake
}

function isSigned(head: string, body: string, signature: string, jwk: webcrypto.JsonWebKey): boolean {
  const key = { key: createPublicKey({ key: jwk, format: "jwk" }), dsaEncoding: "ieee-p1363" } as const
  return verify("sha256", Buffer.from(`${head}.${body}`), key, Buffer.from(signature, "base64url"))
}
