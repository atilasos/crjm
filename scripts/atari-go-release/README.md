# Atari Go portal release

## Rehearsal

Use a dedicated Agent Browser Hub session with the `research` profile. From a candidate checkout with a completed build in `dist`, run:

```bash
PYTHONDONTWRITEBYTECODE=1 python3 scripts/atari-go-release/rehearse.py \
  --candidate-checkout <clean-candidate-checkout> \
  --candidate-sha <approved-candidate-sha> \
  --worker-revision <approved-worker-revision> \
  --browser-session <hub-session> \
  --report artifacts/atari-go-2027/release-rehearsal.json
```

The rehearsal starts scratch portal and tournament user units on separate ports, copies the installed old checkout and assets into temporary storage, and uses a disposable SQLite database and loopback inference fixtures. It verifies the old and new browser tabs through activation and rollback and plays one legal reply at each of the six levels. The N6 reply comes from a CPU fixture with its own model hash. Close the dedicated Hub session after the run. `--browser-session` can be omitted for an HTTP-only run. Pass `--candidate-dist` to use an isolated build from the approved candidate commit.

## Production release

Run this after the candidate has passed the release gates. Keep both checkouts clean and supply the expected SHAs. The script builds a fresh export of the exact candidate commit with `VITE_TOURNAMENT_SERVER_URL=wss://crjmai-torneio.infantinho.xyz` and a frozen Bun lockfile. Put the Bun executable used to freeze the worker on PATH (1.3.14 for the December candidate). Staging checks the content hash of the rebuilt worker, glue and WASM before activation. On the first use, the portal must still use the same old checkout as `crjm-tournament`. Existing systemd unit files and drop-ins remain in place. The script records the original portal drop-in paths and requires its own `90-atari-go-release.conf` path to be unused.

Create a private JSON file with the following keys. The loopback ports and database path are examples. Use the existing absolute learner database path and the actual origin of the running portal. Use the model hash for remote inference or set `candidate_local` to `true` for a local N6.

```json
{
  "root": "/home/proteu/crjm-atari-go-release",
  "portal_unit": "crjm-main.service",
  "tournament_unit": "crjm-tournament.service",
  "portal_url": "http://127.0.0.1:3100",
  "tournament_checkout": "/home/proteu/crjm",
  "tournament_sha": "<running tournament SHA>",
  "candidate_checkout": "/home/proteu/crjm-candidate",
  "candidate_sha": "<approved candidate SHA>",
  "candidate_worker_revision": "<worker and WASM revision from the approved arena>",
  "environment_file": "/home/proteu/crjm/.env.main",
  "learner_db": "/home/proteu/crjm/.data/learner-core-v1.sqlite",
  "old_ai_url": "http://127.0.0.1:8100",
  "candidate_ai_url": "http://127.0.0.1:18102",
  "candidate_inference_settings": {"targetSims": 2000, "leafTactics": false, "device": "cuda"},
  "candidate_model_hash": "<approved model SHA-256>"
}
```

```bash
python3 scripts/atari-go-release/release.py stage /absolute/path/to/release.json
python3 scripts/atari-go-release/release.py activate /absolute/path/to/release.json
python3 scripts/atari-go-release/release.py rollback /absolute/path/to/release.json
```

`stage` prepares read-only copies of both releases. `activate` verifies the running tournament and portal, checks three consecutive remote health responses when applicable, backs up the learner SQLite database with `sqlite3_backup`, and installs a portal-only drop-in referencing `current` for both `WorkingDirectory` and the Atari Go environment file. A single symlink rename selects the code, assets, and inference URL for the next portal process. The script restarts the portal and checks its portal health, bundle, proxy identity, and asset hashes. Keep the private backup available for incident recovery.

`rollback` changes the same symlink back and restarts the portal. The old bundle, older legacy URLs and the candidate's versioned worker/WASM remain available. Keeping the portal drop-in after rollback is necessary for open candidate tabs. The original checkout, original systemd configuration, learner database, and tournament process remain available throughout. The public browser checks and the elected N6 performance check are separate release steps.

## Dispositivo do Mestre no portal

No servidor de produção, usa o comando instalado na conta que corre o portal.

```bash
crjm-atari-go-device status
crjm-atari-go-device cpu
crjm-atari-go-device gpu
```

Usa CPU no treino habitual com um ou dois jogadores. O serviço CPU aceita duas jogadas N6 em simultâneo. Usa GPU quando a latência e a profundidade de pesquisa forem prioritárias. O perfil GPU retoma o serviço calibrado do campeonato, com uma inferência de cada vez.

A troca verifica o modelo no serviço de destino. Reinicia brevemente o portal e valida o JavaScript, o WASM e uma jogada N6 através do proxy. Só então para o serviço anterior e desativa o seu arranque automático. A última seleção fica ativa após reiniciar a máquina. O torneio corre no seu próprio serviço. Podes repetir o mesmo comando para confirmar ou recuperar a seleção.

Os dois perfis usam os pesos do campeonato. A vista CPU reutiliza os ficheiros da versão aprovada e aponta o proxy para `127.0.0.1:18103`. O perfil GPU está em `127.0.0.1:18102`. O `rollback` da versão completa do portal continua a selecionar a cópia anterior e é independente desta troca de dispositivo.

Para reinstalar o comando, copia `device.py` e `release.py` para `~/.local/lib/crjm-atari-go/` e liga `~/.local/bin/crjm-atari-go-device` a `device.py` com permissão de execução. Instala `training/crjm-atari-go-n6-cpu.service` nas unidades de utilizador. Em `~/.config/crjm-atari-go/championship-cpu.env`, usa `MODEL_FILE`, `MODEL_SHA256`, `AZ_SIMS` e `AZ_LEAF_TACTICS` do serviço GPU, o ID da imagem CPU em `IMAGE_ID`, `CPUSET_CPUS=0,2,6,10` e `CPU_THREADS=2`. A imagem CPU é construída com `training/atari-go-cpu.Dockerfile` sobre a imagem GPU já validada, com apenas `atari_go/serve.py` no contexto. Corre `systemctl --user daemon-reload` antes da primeira troca.

## Verify the published portal in Chromium

After activation, open a dedicated Agent Browser Hub session. Set the origin to the published HTTPS portal and supply the manifest from the approved local release. Use a new path for the receipt.

```bash
manifest=/absolute/path/to/approved/dist/ai/atari-go/release.json
revision="$(jq -er .revision "$manifest")"
node scripts/atari-go-release/verify-public.mjs "$portal_origin" "$hub_session" \
  "$revision" "$approved_model_sha256" "$receipt" --manifest "$manifest"
```

When the published portal uses CPU, append `--device cpu`. For the GPU profile, use the command as shown.

The command plays the same opening at all six levels in one anonymous learner session. At each local level it checks the rendered reply against the referee, checks the effective level, and observes Chromium's requests for the versioned worker and WASM. It hashes the browser response bodies when available, or downloads the same URLs if Chromium has already released those bodies. It also checks the separately published WASM glue. It starts a fresh game at N6 and checks one same-origin reply, the rendered stone, the effective level and the approved model identity. Each game stops after the computer's first reply. The browser request filter permits the N6 move request and blocks other writes. Close the Hub session after the command exits.

To rehearse, point the same command at an isolated portal serving the approved assets with a private CPU inference fixture. Pass the fixture's model SHA-256 and append `--fixture`. This mode accepts only an explicit `http://127.0.0.1:PORT` origin and labels the receipt `loopback-fixture`.
