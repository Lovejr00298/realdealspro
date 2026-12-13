// Probe with the same public client configuration as the app; never print its key.
import {readFileSync} from 'node:fs';
import {probe} from '../workers/health/index.mjs';
const html=readFileSync(new URL('../index.html',import.meta.url),'utf8');
const config={SUPABASE_URL:html.match(/const CLOUD_URL='([^']+)'/)?.[1],SUPABASE_PUBLIC_KEY:html.match(/const CLOUD_KEY='([^']+)'/)?.[1]};
const result=await probe(config);
console.log(JSON.stringify(result));
process.exitCode=result.ok?0:1;
