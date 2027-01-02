/**
 * Started by Claude with the path of Serop's mcp.json. Speaks MCP (one JSON message per line) and passes tool calls on to
 * the running app, see mcp.js. It answers for itself what does not need the app, so Claude can start before Serop does.
 */
const fs = require('fs');
const http = require('http');
const readline = require('readline');
const { INSTRUCTIONS, TOOLS } = require('./mcpTools');

const VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'];
const send = (message) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
const failed = (text) => ({ content: [{ type: 'text', text }], isError: true });
const running = new Map();

function call(name, args, id) {
  return new Promise((resolve) => {
    let config;
    try { config = JSON.parse(fs.readFileSync(process.argv[2], 'utf8')); } catch { config = {}; }
    if (!config.enabled) { resolve(failed('Claude is switched off in Serop. The user can switch it on in Settings, Claude.')); return; }
    const body = JSON.stringify({ name, args });
    const req = http.request({ socketPath: config.address, path: '/call', method: 'POST', headers: { Authorization: `Bearer ${config.token}`, 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) } }, (res) => {
      const parts = [];
      res.on('data', (d) => parts.push(d));
      res.on('end', () => {
        try {
          const r = JSON.parse(Buffer.concat(parts).toString('utf8'));
          resolve(res.statusCode === 200 ? r : failed(r.error || `Serop answered ${res.statusCode}`));
        } catch { resolve(failed('Serop gave no readable answer.')); }
      });
    });
    req.on('error', (e) => resolve(failed(/ENOENT|ECONNREFUSED/.test(e.code) ? 'Serop is not running. Ask the user to open it.' : `Serop could not be reached: ${e.message}`)));
    running.set(id, () => { resolve(null); req.destroy(); });
    req.end(body);
  }).finally(() => running.delete(id));
}

async function answer({ id, method, params = {} }) {
  if (method === 'notifications/cancelled') { running.get(params.requestId)?.(); return; }
  if (id === undefined || id === null) return; // other notifications need nothing
  switch (method) {
    case 'initialize': return send({ id, result: { protocolVersion: VERSIONS.includes(params.protocolVersion) ? params.protocolVersion : VERSIONS[0], capabilities: { tools: {} }, serverInfo: { name: 'serop', title: 'Serop', version: '1.0.0' }, instructions: INSTRUCTIONS } });
    case 'ping': return send({ id, result: {} });
    case 'tools/list': return send({ id, result: { tools: TOOLS } });
    case 'tools/call': {
      if (!TOOLS.some((t) => t.name === params.name)) return send({ id, error: { code: -32602, message: `Unknown tool: ${params.name}` } });
      const result = await call(params.name, params.arguments || {}, id);
      return result && send({ id, result }); // null: cancelled, which gets no answer
    }
    default: return send({ id, error: { code: -32601, message: `Unknown method: ${method}` } });
  }
}

readline.createInterface({ input: process.stdin }).on('line', (line) => {
  if (!line.trim()) return;
  let message;
  try { message = JSON.parse(line); } catch { send({ id: null, error: { code: -32700, message: 'Not JSON' } }); return; }
  for (const m of [message].flat()) void answer(m);
}).on('close', () => process.exit(0));
