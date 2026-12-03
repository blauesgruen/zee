/* Local packaging only. Does not connect to GitHub or Supabase. */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root,file),'utf8');
const hash = data => crypto.createHash('sha256').update(data).digest('hex');
const source = read('zeiterfassung.html');
const engine = read('worktime.js');
const offline = read('offline-store.js');
const pwa = read('pwa.js');
const appManifest = read('manifest.webmanifest');
const workerTemplate = read('tools/service-worker.template.js');
const edge = read('supabase/functions/zee-sync/index.js');
const migrationDir = path.join(root,'supabase/migrations');
const migrations = fs.readdirSync(migrationDir).filter(name=>name.endsWith('.sql')).sort();
if (!migrations.length) throw new Error('No migration prepared.');
const sql = migrations.map(name=>read('supabase/migrations/'+name)).join('\n');
const releaseId = hash(source+engine+offline+pwa+appManifest+workerTemplate+edge+sql).slice(0,12);
const scriptName = `worktime.${hash(engine).slice(0,12)}.js`;
const offlineName = `offline-store.${hash(offline).slice(0,12)}.js`;
const pwaName = `pwa.${hash(pwa).slice(0,12)}.js`;
const baseline = JSON.parse(read('prepared-backend/release-baseline.json'));
const icons = JSON.parse(read('prepared-backend/baseline-icons.json'));
const dist = path.resolve(root,'dist');
if (path.dirname(dist) !== root || path.basename(dist) !== 'dist') throw new Error('Output must remain inside this workspace.');
if (fs.existsSync(dist)) {
  if (fs.lstatSync(dist).isSymbolicLink() || fs.realpathSync(dist) !== dist) throw new Error('Refusing to replace redirected output directory.');
  fs.rmSync(dist,{recursive:true});
}
fs.mkdirSync(path.join(dist,'icons'),{recursive:true});
const html = source.replace('<script src="worktime.js"></script>',`<script src="${scriptName}"></script>`).replace('<script src="offline-store.js"></script>',`<script src="${offlineName}"></script>`).replace('<script src="pwa.js" defer></script>',`<script src="${pwaName}" defer></script>`).replace('<html lang="de">',`<html lang="de" data-build="${releaseId}">`);
fs.writeFileSync(path.join(dist,'index.html'),html);
fs.writeFileSync(path.join(dist,scriptName),engine);
fs.writeFileSync(path.join(dist,offlineName),offline);
fs.writeFileSync(path.join(dist,pwaName),pwa);
fs.writeFileSync(path.join(dist,'manifest.webmanifest'),appManifest);
for (const icon of icons) {
  if (!/^icons\/icon-(192|512|maskable-512)\.png$/.test(icon.path)) throw new Error('Unexpected icon path');
  const buffer = Buffer.from(icon.content,'base64');
  const blobHash = crypto.createHash('sha1').update(`blob ${buffer.length}\0`).update(buffer).digest('hex');
  if (blobHash !== icon.gitBlobSha) throw new Error('Icon snapshot corrupted');
  fs.writeFileSync(path.join(dist,icon.path),buffer);
}
const assets = ['./index.html',`./${scriptName}`,`./${offlineName}`,`./${pwaName}`,'./manifest.webmanifest',...icons.map(icon=>'./'+icon.path)];
const worker = workerTemplate.replace('__RELEASE_ID__',releaseId).replace('__ASSETS__',JSON.stringify(assets,null,2));
fs.writeFileSync(path.join(dist,'service-worker.js'),worker);
const shared = path.join(root,'supabase/functions/_shared');
fs.mkdirSync(shared,{recursive:true});
fs.writeFileSync(path.join(shared,'worktime.js'),engine);
const files = [...assets.map(file=>file.slice(2)),'service-worker.js'];
const manifest = {releaseId,preparedOnly:true,publicationAuthorized:false,files:files.map(file=>({path:file,sha256:hash(fs.readFileSync(path.join(dist,file)))})),backend:{entry:'supabase/functions/zee-sync/index.js',sha256:hash(edge),sharedCalculationSha256:hash(engine),migrations:migrations.map(name=>({path:'supabase/migrations/'+name,sha256:hash(read('supabase/migrations/'+name))}))}};
fs.writeFileSync(path.join(root,'prepared-backend/release-package.json'),JSON.stringify(manifest,null,2)+'\n');
console.log(`Prepared local release ${releaseId} in ${dist}; no publication performed.`);
