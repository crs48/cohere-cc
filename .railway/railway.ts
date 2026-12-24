/**
 * Everything Cohere runs on, on Railway. After a change:
 *
 *   railway config plan    shows what would be different
 *   railway config apply   makes it so
 */
import { bucket, defineRailway, github, postgres, preserve, project, service } from "railway/iac"

export default defineRailway(() => {
  // Railway backs it up by itself. The README says how, and how to go back to an earlier moment.
  const db = postgres("Postgres")
  // `railway postgres pitr enable` made this. Everything needed to go back in time is in it, and
  // without this line, applying this file would delete it. The region has to be the one that
  // `railway bucket info --bucket Postgres-PITR` shows.
  const recovery = bucket("Postgres-PITR", { region: "sjc" })

  const web = service("cohere", {
    // Whatever lands on main goes live as soon as the tests have passed.
    source: github("crs48/cohere-cc", { branch: "main", checkSuites: true }),
    // The old version keeps answering until the new one says it is healthy.
    healthcheck: "/healthz",
    healthcheckTimeout: 120,
    deploy: { overlapSeconds: 5, drainingSeconds: 15, restartPolicyType: "ALWAYS" },
    env: {
      DATABASE_URL: db.env.DATABASE_URL,
      // Set by hand when they are needed. Applying this file must not take them away again.
      PUBLIC_URL: preserve(),
      NEW_QUESTIONS: preserve(),
      REVIEW_KEY: preserve(),
      CONTACT: preserve(),
    },
  })

  return project("cohere-cc", { resources: [db, recovery, web] })
})
