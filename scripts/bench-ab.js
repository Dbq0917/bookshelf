// Alternates baseline and refactored benchmark runs in separate child
// processes so both versions are measured under the same machine conditions.
// Usage: node scripts/bench-ab.js [rounds]
'use strict';

const {spawn} = require('child_process');
const path = require('path');

const rounds = parseInt(process.argv[2], 10) || 6;
const node = process.execPath;
const benchScript = path.join(__dirname, 'bench-hydrate.js');

const versions = [
  {name: 'baseline', cwd: '/tmp/bookshelf-baseline'},
  {name: 'refactor', cwd: path.join(__dirname, '..')}
];

function run(version) {
  return new Promise((resolve, reject) => {
    const child = spawn(node, [benchScript], {cwd: version.cwd});
    let output = '';
    child.stdout.on('data', (chunk) => {
      output += chunk;
    });
    child.stderr.on('data', (chunk) => {
      process.stderr.write(chunk);
    });
    child.on('error', reject);
    child.on('exit', (code) => {
      if (code !== 0) return reject(new Error(`${version.name} exited ${code}`));
      const line = output.split('\n').find((entry) => entry.startsWith('SUMMARY'));
      const metrics = {};
      for (const pair of line.split(/\s+/).slice(1)) {
        const [key, value] = pair.split('=');
        metrics[key] = parseFloat(value);
      }
      resolve(metrics);
    });
  });
}

function median(values) {
  const sorted = values.slice().sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

async function main() {
  const samples = {baseline: [], refactor: []};

  for (let round = 0; round < rounds; round++) {
    for (const version of versions) {
      const metrics = await run(version);
      samples[version.name].push(metrics);
      console.log(
        `${version.name.padEnd(9)} round ${round + 1}: ` +
          `single=${metrics.single.toFixed(4)} singleEager=${metrics.singleEager.toFixed(4)} ` +
          `collection=${metrics.collection.toFixed(4)} eager=${metrics.eager.toFixed(4)}`
      );
    }
  }

  const keys = ['single', 'singleEager', 'collection', 'eager'];
  console.log('\n=== A/B summary (ms/run) ===');
  for (const key of keys) {
    const base = samples.baseline.map((sample) => sample[key]);
    const changed = samples.refactor.map((sample) => sample[key]);
    const baseMin = Math.min(...base);
    const changedMin = Math.min(...changed);
    const baseMedian = median(base);
    const changedMedian = median(changed);
    const deltaMin = ((changedMin - baseMin) / baseMin) * 100;
    const deltaMedian = ((changedMedian - baseMedian) / baseMedian) * 100;
    console.log(
      `${key.padEnd(12)} min ${baseMin.toFixed(4)} -> ${changedMin.toFixed(4)} (${deltaMin.toFixed(2)}%)  ` +
        `median ${baseMedian.toFixed(4)} -> ${changedMedian.toFixed(4)} (${deltaMedian.toFixed(2)}%)`
    );
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
