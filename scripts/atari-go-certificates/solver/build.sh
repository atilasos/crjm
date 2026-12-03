#!/usr/bin/env bash
# Compila o solver táctico independente (precisa de g++ >= 11).
set -euo pipefail
cd "$(dirname "$0")"
g++ -O2 -std=c++17 -march=native -Wall -Wno-unused-variable -o atari_cert atari_cert.cpp
echo "atari_cert compilado: $(sha256sum atari_cert | cut -c1-16)"
