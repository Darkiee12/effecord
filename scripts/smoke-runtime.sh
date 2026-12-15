#!/usr/bin/env bash
set -euo pipefail

RUNTIME="${1:?Usage: scripts/smoke-runtime.sh <node|bun|deno|workerd> <tarball-path>}"
TARBALL_INPUT="${2:?Usage: scripts/smoke-runtime.sh <node|bun|deno|workerd> <tarball-path>}"
EFFECT_VERSION="4.2.1"
MINIFLARE_VERSION="5.20261208.1"

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TARBALL="$(cd "$(dirname "${TARBALL_INPUT}")" && pwd)/$(basename "${TARBALL_INPUT}")"

if [[ ! -f "${TARBALL}" ]]; then
  echo "Tarball not found: ${TARBALL}" >&2
  exit 1
fi

TMP_DIR="$(mktemp -d "${TMPDIR:-/tmp}/effecord-runtime-${RUNTIME}-XXXXXX")"
trap 'rm -rf "${TMP_DIR}"' EXIT

cat > "${TMP_DIR}/package.json" <<'EOF'
{
  "name": "effecord-runtime-smoke",
  "private": true,
  "type": "module"
}
EOF

cp "${REPO_ROOT}/test/smoke/consumer.ts" "${TMP_DIR}/consumer.ts"

install_deps() {
  if [[ -d "${REPO_ROOT}/node_modules/effect" ]]; then
    mkdir -p "${TMP_DIR}/node_modules/effecord"
    tar -xzf "${TARBALL}" --strip-components=1 -C "${TMP_DIR}/node_modules/effecord"
    ln -s "${REPO_ROOT}/node_modules/effect" "${TMP_DIR}/node_modules/effect"
  else
    npm --prefix "${TMP_DIR}" install --ignore-scripts --no-audit --no-fund --no-save "${TARBALL}" "effect@${EFFECT_VERSION}"
  fi
}

case "${RUNTIME}" in
  bun)
    install_deps
    (cd "${TMP_DIR}" && bun run consumer.ts)
    echo "[smoke-runtime] bun passed"
    ;;

  node)
    npm --prefix "${TMP_DIR}" install --ignore-scripts --no-audit --no-fund --no-save "${TARBALL}" "effect@${EFFECT_VERSION}"
    (cd "${TMP_DIR}" && node consumer.ts)
    echo "[smoke-runtime] node ($(node -v)) passed"
    ;;

  deno)
    npm --prefix "${TMP_DIR}" install --ignore-scripts --no-audit --no-fund --no-save "${TARBALL}" "effect@${EFFECT_VERSION}"
    cat > "${TMP_DIR}/deno.json" <<'EOF'
{
  "nodeModulesDir": "manual"
}
EOF
    (cd "${TMP_DIR}" && deno check consumer.ts && deno run --allow-read consumer.ts)
    echo "[smoke-runtime] deno ($(deno --version | head -n 1)) passed"
    ;;

  workerd)
    install_deps
    cp "${REPO_ROOT}/test/smoke/worker-consumer.ts" "${TMP_DIR}/worker-consumer.ts"
    cp "${REPO_ROOT}/test/smoke/worker-fast-consumer.ts" "${TMP_DIR}/worker-fast-consumer.ts"

    (cd "${TMP_DIR}" && bun build worker-consumer.ts --target=browser --format=esm --outfile=worker-strict.mjs)
    (cd "${TMP_DIR}" && bun build worker-fast-consumer.ts --target=browser --format=esm --outfile=worker-fast.mjs)

    npm --prefix "${TMP_DIR}" install --ignore-scripts --no-audit --no-fund --no-save "miniflare@${MINIFLARE_VERSION}"

    cat > "${TMP_DIR}/run-workerd.mjs" <<'EOF'
import { readFileSync } from "node:fs";
import { Miniflare } from "miniflare";

const toHex = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");

const keyPair = await crypto.subtle.generateKey("Ed25519", true, ["sign", "verify"]);
const publicKeyHex = toHex(new Uint8Array(await crypto.subtle.exportKey("raw", keyPair.publicKey)));

const sign = async (body, tamper = false) => {
  const timestamp = String(Math.floor(Date.now() / 1000));
  const bytes = new TextEncoder().encode(timestamp + body);
  const sig = new Uint8Array(await crypto.subtle.sign("Ed25519", keyPair.privateKey, bytes));
  if (tamper) sig[0] ^= 0xff;
  return {
    "content-type": "application/json",
    "x-signature-ed25519": toHex(sig),
    "x-signature-timestamp": timestamp,
  };
};

for (const scriptPath of ["./worker-strict.mjs", "./worker-fast.mjs"]) {
  const mf = new Miniflare({
    workers: [
      {
        config: {
          name: "effecord-smoke",
          compatibilityDate: "2026-01-01",
          compatibilityFlags: [],
          manifest: {
            mainModule: "worker.mjs",
            modules: {
              "worker.mjs": {
                type: "esm",
                contents: readFileSync(scriptPath, "utf8"),
              },
            },
          },
          env: {
            DISCORD_PUBLIC_KEY: { type: "text", value: publicKeyHex },
          },
        },
      },
    ],
  });

  try {
    const pingBody = JSON.stringify({
      id: "100000000000000001",
      application_id: "100000000000000002",
      type: 1,
      token: "smoke-interaction-token",
      version: 1,
    });

    const pingRes = await mf.dispatchFetch("https://worker.effecord.dev/interactions", {
      method: "POST",
      headers: await sign(pingBody),
      body: pingBody,
    });
    const pingText = await pingRes.text();
    if (pingRes.status !== 200 || pingText !== '{"type":1}') {
      throw new Error(`${scriptPath}: expected PING 200 {"type":1}, got ${pingRes.status} ${pingText}`);
    }

    const cmdBody = JSON.stringify({
      id: "100000000000000003",
      application_id: "100000000000000002",
      type: 2,
      token: "smoke-interaction-token",
      version: 1,
      channel_id: "100000000000000005",
      user: {
        id: "100000000000000006",
        username: "smokeuser",
        discriminator: "0",
        global_name: null,
        avatar: null,
      },
      data: { id: "100000000000000004", name: "ping", type: 1 },
    });

    const cmdRes = await mf.dispatchFetch("https://worker.effecord.dev/interactions", {
      method: "POST",
      headers: await sign(cmdBody),
      body: cmdBody,
    });
    const cmdText = await cmdRes.text();
    if (cmdRes.status !== 200 || !cmdText.includes('"content":"Pong!"')) {
      throw new Error(`${scriptPath}: expected /ping 200 Pong!, got ${cmdRes.status} ${cmdText}`);
    }

    const badRes = await mf.dispatchFetch("https://worker.effecord.dev/interactions", {
      method: "POST",
      headers: await sign(pingBody, true),
      body: pingBody,
    });
    if (badRes.status !== 401) {
      throw new Error(`${scriptPath}: expected tampered signature 401, got ${badRes.status}`);
    }
  } finally {
    await mf.dispose();
  }
}
EOF

    (cd "${TMP_DIR}" && node run-workerd.mjs)
    echo "[smoke-runtime] workerd (strict + fast) passed"
    ;;

  *)
    echo "Unsupported runtime: ${RUNTIME} (expected node, bun, deno, or workerd)" >&2
    exit 1
    ;;
esac
