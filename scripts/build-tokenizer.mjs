import {build} from 'esbuild';
await build({stdin:{contents:"import {Tiktoken} from 'js-tiktoken/lite';import ranks from 'js-tiktoken/ranks/o200k_base';export const encoding=new Tiktoken(ranks);",resolveDir:process.cwd()},outfile:'vendor/tokenizer.js',bundle:true,format:'esm',minify:true,legalComments:'eof'});
