/** The real server with a database of its own, empty at the start of every run. */
import postgres from "postgres"

const url = new URL(process.env.TEST_DATABASE_URL ?? "postgres://cohere:cohere@127.0.0.1:54329/cohere")
const name = `e2e_${process.env.PORT}`
const admin = postgres(url.href, { max: 1, onnotice: () => {} })
await admin`drop database if exists ${admin(name)} with (force)`
await admin`create database ${admin(name)}`
await admin.end()

url.pathname = `/${name}`
process.env.DATABASE_URL = url.href
await import("../server/main.ts")
