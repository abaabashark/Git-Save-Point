// Minimal asar reader: extracts files matching a path filter from app.asar.
// asar format: uint32LE pickle-header-length? No: 4-byte LE size of header-pickle, then pickle payload = header JSON.
// Standard layout: [4 bytes: headerSize][headerSize bytes: JSON header (with 8-byte pickle prefix inside for older format)]
// We handle the common modern format: 4-byte LE uint32 = size of the JSON blob that follows (the JSON itself may start
// with a 4-byte alignment prefix; we locate the first '{').
'use strict';
const fs = require('fs');
const path = require('path');

const asarPath = process.argv[2];
const outDir = process.argv[3];
const filter = process.argv[4]; // substring match on stored path

const fd = fs.openSync(asarPath, 'r');
// Observed layout: u32@0=4, u32@4=jsonTotal, u32@8=jsonTotal-4, u32@12=jsonTotal-11?, JSON at offset 16.
const jsonStart = 16;
const probe = Buffer.alloc(4);
fs.readSync(fd, probe, 0, 4, jsonStart - 4);
const jsonLenHint = probe.readUInt32LE(0);
const scanBuf = Buffer.alloc(jsonLenHint + 64);
fs.readSync(fd, scanBuf, 0, scanBuf.length, jsonStart);
if (scanBuf[0] !== 0x7b) throw new Error('no JSON at offset 16');
let depth = 0, jsonEnd = -1, inStr = false, esc = false;
for (let i = 0; i < scanBuf.length; i++) {
  const c = scanBuf[i];
  if (inStr) {
    if (esc) esc = false;
    else if (c === 0x5c) esc = true;
    else if (c === 0x22) inStr = false;
    continue;
  }
  if (c === 0x22) inStr = true;
  else if (c === 0x7b) depth++;
  else if (c === 0x7d) { depth--; if (depth === 0) { jsonEnd = i + 1; break; } }
}
if (jsonEnd < 0) throw new Error('header JSON end not found');
const header = JSON.parse(scanBuf.slice(0, jsonEnd).toString('utf8'));
const jsonAbsEnd = jsonStart + jsonEnd;
const dataStart = Math.ceil(jsonAbsEnd / 4) * 4; // data region, 4-aligned after header pickle

const files = [];
(function walk(node, prefix) {
  if (node.files) {
    for (const [name, child] of Object.entries(node.files)) {
      walk(child, prefix ? prefix + '/' + name : name);
    }
  } else {
    files.push({ path: prefix, offset: Number(node.offset), size: node.size, unpacked: Boolean(node.unpacked) });
  }
})(header, '');

// Validate dataStart against the first small file whose content should be text.
const sample = files.find((f) => !f.unpacked && f.size > 2 && f.size < 4096 && f.path.endsWith('.json'));
if (sample) {
  const buf = Buffer.alloc(sample.size);
  fs.readSync(fd, buf, 0, sample.size, dataStart + sample.offset);
  const text = buf.toString('utf8');
  if (!text.startsWith('{') && !text.startsWith('[')) {
    throw new Error('dataStart validation failed; adjust alignment. sample=' + sample.path);
  }
}

const matched = files.filter((f) => !f.unpacked && f.path.includes(filter));
fs.mkdirSync(outDir, { recursive: true });
for (const f of matched) {
  const rel = f.path.replace(/[\\/]/g, '__');
  const out = fs.openSync(path.join(outDir, rel), 'w');
  const buf = Buffer.alloc(f.size);
  fs.readSync(fd, buf, 0, f.size, dataStart + f.offset);
  fs.writeSync(out, buf);
  fs.closeSync(out);
}
console.log(JSON.stringify({ totalEntries: files.length, matched: matched.length, first: matched.slice(0, 40).map((f) => f.path) }, null, 2));
