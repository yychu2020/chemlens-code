import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';

const output = process.argv[2];
if (!output) throw Error('Provide an output path for the portable API bundle.');
const project = fileURLToPath(new URL('../', import.meta.url));
const api = join(project,'server/api.mjs');
const original = await readFile(api,'utf8');
const anchor = 'async function signedInScope(request) {';
if (original.split(anchor).length !== 2) throw Error('The portable scope adapter needs review.');

await build({stdin:{contents:`export {handleApi} from './server/api.mjs';
export {LOCAL_PDF_UPLOAD_BYTES,PDF_FORM_OVERHEAD_BYTES} from './pdf-upload-limits.js';
export {handleCatalog} from './server/catalog.mjs';
export {runInLocalScope} from './deploy/node28/scope.mjs';`,resolveDir:project,sourcefile:'node28-api.mjs'},
  bundle:true, format:'esm', platform:'node', target:'node22', packages:'external', outfile:output,
  plugins:[{name:'portable-api',setup(builder) {
    builder.onLoad({filter:/server[\\/]api\.mjs$/}, async ({path}) => {
      if (path !== api) return;
      return {contents:"import {readLocalScope} from '../deploy/node28/scope.mjs';\n"+
        original.replace(anchor,anchor+'\n  const local=readLocalScope(); if(local) return local;'),loader:'js'};
    });
    builder.onLoad({filter:/verified-recoveries\.mjs$/},()=>({contents:'export const verifiedRecoveries={};',loader:'js'}));
    builder.onLoad({filter:/known-figure-geometry\.mjs$/},()=>({contents:'export const sourceGeometryRevision=()=>"";export function applySourceGeometry(){return false;}',loader:'js'}));
  }}],
});
