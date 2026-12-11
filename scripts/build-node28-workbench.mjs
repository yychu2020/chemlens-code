import {createHash} from 'node:crypto';
import {readFile, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {build} from 'esbuild';

const workbench = process.argv[2];
if (!workbench) throw Error('Provide the extracted portable workbench directory.');
const source = await readFile(join(workbench,'index.html'),'utf8');
const entry = /src="app(?:-[a-f0-9]{12})?\.js"/u;
if (!entry.test(source)) throw Error('The portable HTML entrypoint is missing.');

const bundle = await build({entryPoints:[join(workbench,'app.js')], bundle:true, write:false, format:'esm',
  platform:'browser', target:'es2022', minify:true, external:['./vendor/*','./assets/*']});
const bytes = bundle.outputFiles[0].contents;
const name = 'app-' + createHash('sha256').update(bytes).digest('hex').slice(0,12) + '.js';
await writeFile(join(workbench,name),bytes);
await writeFile(join(workbench,'index.html'),source.replace(entry,`src="${name}"`));
console.log(name);
