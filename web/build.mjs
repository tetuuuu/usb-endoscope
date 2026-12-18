import {mkdir,copyFile,cp,readFile,writeFile,rename,readdir} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {dirname} from 'node:path';
process.chdir(dirname(fileURLToPath(import.meta.url)));
const files=['index.html','style.css',...(await readdir('src')).map(n=>`src/${n}`)];
const hash=createHash('sha256');for(const file of files)hash.update(await readFile(file));
const version=hash.digest('hex').slice(0,12);
await mkdir('dist',{recursive:true});
// Immutable version directory prevents mixing an open page with a newer worker.
await cp('src',`dist/assets/${version}`,{recursive:true});
await copyFile('style.css',`dist/assets/${version}/style.css`);
// Inline protocol.mjs into dist app.mjs so self-signed HTTPS needs zero extra module/worker subresource fetches.
const protocolInlined=(await readFile('src/protocol.mjs','utf8')).replace('export class JpegStream','class JpegStream');
const appBundled=(await readFile('src/app.mjs','utf8')).replace("import {JpegStream} from './protocol.mjs';",protocolInlined);
await writeFile(`dist/assets/${version}/app.mjs`,appBundled);
let html=await readFile('index.html','utf8');
html=html.replace('./style.css',`./assets/${version}/style.css`).replace('./src/app.mjs',`./assets/${version}/app.mjs`).replace('LOCAL USB VIEWER',`LOCAL USB VIEWER · ${version}`);
await writeFile('dist/index.next.html',html);await rename('dist/index.next.html','dist/index.html');
console.log(`Static build: web/dist, version ${version}`);
