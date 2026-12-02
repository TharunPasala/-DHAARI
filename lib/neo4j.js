'use strict';
// Neo4j HTTP Transactional API adapter.
// Does NOT fake Neo4j responses when credentials are absent.

function isNeo4jConfigured() {
  return !!(process.env.NEO4J_URI && process.env.NEO4J_USER && process.env.NEO4J_PASSWORD);
}

function getNeo4jStatus() {
  return {
    configured: isNeo4jConfigured(),
    mode: isNeo4jConfigured() ? 'live' : 'not_configured',
    uri: process.env.NEO4J_URI ? '[configured]' : null,
    note: isNeo4jConfigured()
      ? 'Neo4j relationship graph connected.'
      : 'Neo4j not configured. Set NEO4J_URI, NEO4J_USER, and NEO4J_PASSWORD to enable live graph queries. SQLite remains the transactional source of truth.'
  };
}

async function runCypher(statement, parameters = {}) {
  if (!isNeo4jConfigured()) {
    return { ok: false, mode: 'not_configured', results: [] };
  }
  const base = process.env.NEO4J_URI.replace(/\/$/, '');
  const auth = Buffer.from(`${process.env.NEO4J_USER}:${process.env.NEO4J_PASSWORD}`).toString('base64');
  const res = await fetch(`${base}/db/neo4j/tx/commit`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Basic ${auth}` },
    body: JSON.stringify({ statements: [{ statement, parameters }] })
  });
  if (!res.ok) throw new Error(`Neo4j HTTP error: ${res.status}`);
  return res.json();
}

module.exports = { isNeo4jConfigured, getNeo4jStatus, runCypher };
