#!/usr/bin/env bash
set -euo pipefail

report_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
cd -- "$report_dir/../../.."
private_dir=${1:?Indique o diretório privado do avaliador}
freeze_commit=${2:?Indique o commit com o congelamento pré-reserva}
rel=artifacts/y-arena/n5-a3
freeze=$report_dir/freeze.json
sha=$(sha256sum "$freeze" | cut -d' ' -f1)
cmp <(printf '%s\n' "$sha") "$private_dir/n5-a3-frozen.sha256"
git show "$freeze_commit:$rel/freeze.json" | cmp - "$freeze"
for name in mobile-n4.json mobile-n5.json reduced-config.json; do
  git show "$freeze_commit:$rel/$name" | cmp - "$report_dir/$name"
done

if [[ -n $(find "$private_dir" -maxdepth 1 -name 'n5-a3-*-started.sha256' -print -quit) ]]; then
  printf 'Já existe um marcador de abertura para A3.\n' >&2
  exit 1
fi
for name in n5-n4-normal n5-n4-reduced n5-n4-empty tactics tactics-reduced mobile-tactics swap-sweep archive reference; do
  if [[ -e "$report_dir/$name.log" || -e "$report_dir/$name.json" || -e "$private_dir/n5-a3-$name-started.sha256" ]]; then
    printf 'Já existe um registo de %s.\n' "$name" >&2
    exit 1
  fi
done

run() {
  local name=$1 required_output=$2 code=0
  shift 2
  systemd-run --user --scope --quiet --unit="crjm-y-n5a3-$name" \
    flock -x /tmp/crjm-y-benchmark.lock "$@" > "$report_dir/$name.log" 2>&1 || code=$?
  printf '%s\t%s\t%s\n' "$name" "$code" "$(date -u +%FT%TZ)" >> "$report_dir/exit-codes.tsv"
  if [[ ! -s "$required_output" ]]; then
    tail -n 25 "$report_dir/$name.log" >&2
    printf 'Ensaio %s terminou sem rasto, código %s\n' "$name" "$code" >&2
  fi
}

arena=(bun scripts/y-arena.ts)
reserved=(--private-dir "$private_dir" --freeze "$freeze")
run mobile-tactics "$report_dir/mobile-tactics.json" bash "$report_dir/mobile.sh" 5 "$private_dir"

for name in reference archive; do
  run "$name" "$private_dir/n5-a3-$name-run.json.gz" bash -c '
    set -euo pipefail
    output=$1
    shift
    bun scripts/y-external-play.ts held-out "$@" > "$output"
  ' bash "$report_dir/$name.json" "${reserved[@]}" --attempt n5-a3 --lot "$name"
done

for name in n5-n4-normal n5-n4-reduced n5-n4-empty tactics tactics-reduced; do
  lot=$name
  profile=()
  if [[ $name == tactics-reduced ]]; then
    lot=tactics
    profile=(--profile reduced)
  fi
  run "$name" "$report_dir/$name.json" "${arena[@]}" --lot "n5-a3-$lot" "${reserved[@]}" "${profile[@]}" --out "$report_dir/$name.json"
done
run swap-sweep "$report_dir/swap-sweep.json" "${arena[@]}" --mode swap --higher 5 --lower 4 --seed 198731 --out "$report_dir/swap-sweep.json"
