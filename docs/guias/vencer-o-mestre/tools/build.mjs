#!/usr/bin/env node
// Gera vencer-o-mestre.html a partir de guia.src.html + dados.json.
//   node docs/guias/vencer-o-mestre/tools/build.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = fs.readFileSync(path.join(root, 'guia.src.html'), 'utf8');
const data = JSON.parse(fs.readFileSync(path.join(root, 'dados.json'), 'utf8'));
if (!src.includes('__DADOS__')) throw new Error('marcador __DADOS__ em falta');
const json = JSON.stringify(data).replace(/</g, '\\u003c');
fs.writeFileSync(path.join(root, 'vencer-o-mestre.html'), src.replace('__DADOS__', () => json));
console.log(`vencer-o-mestre.html: ${(fs.statSync(path.join(root, 'vencer-o-mestre.html')).size / 1024).toFixed(1)} KiB`);
