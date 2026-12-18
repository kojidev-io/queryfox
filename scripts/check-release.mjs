// Stops a release whose tag, version numbers or updater key do not fit together.
import { readFileSync } from 'node:fs';

const tag = process.argv[2];
const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const config = JSON.parse(read('src-tauri/tauri.conf.json'));

const versions = {
  'package.json': JSON.parse(read('package.json')).version,
  'src-tauri/tauri.conf.json': config.version,
  'src-tauri/Cargo.toml': read('src-tauri/Cargo.toml').match(/^version = "(.+)"/m)?.[1],
};

const problems = Object.entries(versions)
  .filter(([, version]) => tag !== `v${version}`)
  .map(([file, version]) => `${file} says ${version}, but the tag is ${tag}`);
if (!config.plugins?.updater?.pubkey) problems.push('plugins.updater.pubkey is empty in src-tauri/tauri.conf.json');

if (problems.length) {
  console.error(problems.join('\n'));
  process.exit(1);
}
