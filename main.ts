import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

type Entry = [string, number];

// Keep only the best ten: count descending, then word ascending.
// A candidate that cannot displace the current tenth entry is dropped
// without disturbing the list.
function consider(top: Entry[], word: string, count: number): void {
  if (top.length === 10) {
    const last = top[9];
    if (count < last[1] || (count === last[1] && word > last[0])) return;
  }
  let index = top.length;
  while (index > 0) {
    const other = top[index - 1];
    if (other[1] > count || (other[1] === count && other[0] < word)) break;
    index--;
  }
  top.splice(index, 0, [word, count]);
  if (top.length > 10) top.pop();
}

// Long words are counted fastest as strings: the regular expression finds
// them natively and the Map hashes them natively, so no per-letter work
// happens in JavaScript.
function topByStringMap(buffer: Buffer): Entry[] {
  const counts = new Map<string, number>();
  const words = buffer.toString('latin1').match(/[a-z]+/g) || [];
  for (const word of words) counts.set(word, (counts.get(word) || 0) + 1);
  const top: Entry[] = [];
  for (const [word, count] of counts) {
    if (top.length === 10 && count < top[9][1]) continue;
    consider(top, word, count);
  }
  return top;
}

// Ordinary short words are counted in a purpose-built hash table over the
// raw bytes. Each slot remembers where its word lives in the buffer, so a
// word is only turned into a string when it is a candidate for the top ten.
// The stored hash and length reject almost every collision before any byte
// comparison, and equal hashes still compare every byte, so words crafted
// to collide under common hashes are never merged.
function topByByteTable(buffer: Buffer): Entry[] {
  let capacity = 1024;
  while (capacity < buffer.length / 8) capacity <<= 1;

  let starts = new Int32Array(capacity).fill(-1);
  let lengths = new Int32Array(capacity);
  let counts = new Int32Array(capacity);
  let hashes = new Int32Array(capacity);
  let occupied = new Int32Array(capacity);
  let distinct = 0;

  const grow = (): void => {
    const oldStarts = starts;
    const oldLengths = lengths;
    const oldCounts = counts;
    const oldHashes = hashes;
    const oldOccupied = occupied;
    capacity <<= 1;
    starts = new Int32Array(capacity).fill(-1);
    lengths = new Int32Array(capacity);
    counts = new Int32Array(capacity);
    hashes = new Int32Array(capacity);
    occupied = new Int32Array(capacity);
    const mask = capacity - 1;
    for (let k = 0; k < distinct; k++) {
      const from = oldOccupied[k];
      let slot = oldHashes[from] & mask;
      while (starts[slot] >= 0) slot = (slot + 1) & mask;
      starts[slot] = oldStarts[from];
      lengths[slot] = oldLengths[from];
      counts[slot] = oldCounts[from];
      hashes[slot] = oldHashes[from];
      occupied[k] = slot;
    }
  };

  let start = -1;
  let hash = 0;
  for (let i = 0; i <= buffer.length; i++) {
    const byte = i < buffer.length ? buffer[i] : 32;
    if (byte >= 97 && byte <= 122) {
      if (start < 0) {
        start = i;
        hash = 2166136261;
      }
      hash = Math.imul(hash ^ byte, 16777619);
    } else if (start >= 0) {
      if (distinct * 4 >= capacity * 3) grow();
      const length = i - start;
      const mask = capacity - 1;
      let slot = hash & mask;
      for (;;) {
        const other = starts[slot];
        if (other < 0) {
          starts[slot] = start;
          lengths[slot] = length;
          counts[slot] = 1;
          hashes[slot] = hash;
          occupied[distinct++] = slot;
          break;
        }
        if (lengths[slot] === length && hashes[slot] === hash) {
          let same = true;
          for (let j = 0; j < length; j++) {
            if (buffer[other + j] !== buffer[start + j]) {
              same = false;
              break;
            }
          }
          if (same) {
            counts[slot]++;
            break;
          }
        }
        slot = (slot + 1) & mask;
      }
      start = -1;
    }
  }

  const top: Entry[] = [];
  for (let k = 0; k < distinct; k++) {
    const slot = occupied[k];
    const count = counts[slot];
    if (top.length === 10 && count < top[9][1]) continue;
    const word = buffer.toString('latin1', starts[slot], starts[slot] + lengths[slot]);
    consider(top, word, count);
  }
  return top;
}

// A short sample decides which counter fits this input: texts of very long
// words take the string path, everything else the byte table. Either path
// is exact for every input; the sample only affects speed.
function averageWordLength(buffer: Buffer): number {
  const sample = Math.min(buffer.length, 16384);
  let letters = 0;
  let words = 0;
  let inWord = false;
  for (let i = 0; i < sample; i++) {
    const byte = buffer[i];
    if (byte >= 97 && byte <= 122) {
      letters++;
      if (!inWord) {
        words++;
        inWord = true;
      }
    } else {
      inWord = false;
    }
  }
  return words === 0 ? 0 : letters / words;
}

const inputDir = process.env.MAKEFUN_INPUT_DIR || '/input';
const outputDir = process.env.MAKEFUN_OUTPUT_DIR || '/output';
const inputName = readdirSync(inputDir).find((name) => name.endsWith('.in'));

if (inputName) {
  const buffer = readFileSync(join(inputDir, inputName));
  const top = averageWordLength(buffer) > 24 ? topByStringMap(buffer) : topByByteTable(buffer);
  mkdirSync(outputDir, { recursive: true });
  const outputName = `${inputName.slice(0, -3)}.out`;
  const output = top.map(([word, count]) => `${word} ${count}`).join('\n');
  writeFileSync(join(outputDir, outputName), output ? `${output}\n` : '', { mode: 0o644 });
}
