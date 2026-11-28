import pg from "pg";

const adminUrl = "postgresql://postgres:Qwerty%401@localhost:5432/postgres";
const dbName = "mydbhir";

const client = new pg.Client({ connectionString: adminUrl });
await client.connect();
const exists = await client.query("SELECT 1 FROM pg_database WHERE datname = $1", [dbName]);
if (exists.rowCount === 0) {
  await client.query(`CREATE DATABASE ${dbName}`);
  console.log(`CREATED ${dbName}`);
} else {
  console.log(`EXISTS ${dbName}`);
}
await client.end();
