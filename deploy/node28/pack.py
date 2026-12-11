"""Build a release over a previously deployed portable 28 bundle."""

import gzip
import argparse
import io
import json
from pathlib import Path
import shutil
import subprocess
import tarfile
import tempfile
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo


HERE = Path(__file__).resolve().parent
PROJECT = HERE.parents[1]
FRONTEND = ('app.js', 'cloud-client.js', 'pdf-upload-limits.js', 'workspace-backup.js', 'paper-batch.js', 'reference-import-ui.js', 'workspace-backup-ui.js', 'daily-review.js', 'daily-discovery-ui.js',
            'discovery-workspace-ui.js', 'discovery-single-ui.js', 'discovery-report-ui.js', 'discovery-report.js', 'discovery-trends-ui.js', 'discovery-trends.js', 'paper-discovery.js', 'paper-identity.js',
            'wechat-copy.js', 'wechat-export-ui.js', 'article-export.js', 'article-export-ui.js', 'wechat-layout.js', 'wechat-preflight.js', 'wechat-manuscript-ui.js', 'wechat-reconciliation-ui.js', 'paper-citations.js', 'paper-affiliations.js', 'pdf-preflight.js',
            'paper-source-pane.js', 'reading-lists.js', 'reading-lists-ui.js', 'library-search-ui.js', 'research-preferences.js', 'research-preferences-ui.js',
            'report-delivery-ui.js','palette-view.js', 'gallery-tools.js', 'publication-tracker.js', 'styles.css')
RUNTIME = ('pilot.mjs', 'pilot-auth.mjs', 'pilot-invites.mjs', 'pilot-sessions.mjs',
           'campus-ingress.mjs', 'daily-scheduler.mjs', 'server.mjs','personal-services.mjs','report-mail.py','personal-settings.html', 'storage.mjs', 'setup.html')
TRANSFER_ZIP = 'chemlens-browser-import.zip'
CAMPUS_URL = 'https://chemlens.example.test:48443/'
EXTENSION_FILES = ('background.js', 'bridge.js', 'popup.html', 'popup.js', 'article-parser.html', 'article-parser.js')


def package_transfer_tool(destination, site=None):
    source = PROJECT / 'assets/browser-import'
    manifest = json.loads((source / 'manifest.json').read_text(encoding='utf8'))
    if site:
        manifest['homepage_url'] = site
        manifest['content_scripts'][0]['matches'] = [site + '*']
    prefix = 'chemlens-browser-import/'
    with ZipFile(destination, 'w') as archive:
        def add(name, payload):
            archive.writestr(ZipInfo(prefix + name), payload, compress_type=ZIP_DEFLATED)

        for name in EXTENSION_FILES:
            add(name, (source / name).read_bytes())
        add('manifest.json', json.dumps(manifest, ensure_ascii=False, indent=2) + '\n')
        instructions = (source / 'README.txt').read_text(encoding='utf8')
        if site:
            instructions = '校园网研图入口 ' + site + '\n\n' + instructions
        add('README.txt', instructions)


def replace(archive, name, path):
    payload = path.read_bytes()
    entry = tarfile.TarInfo(name)
    entry.mode = 0o644
    entry.size = len(payload)
    archive.addfile(entry, io.BytesIO(payload))


def build(baseline, output):
    if baseline.resolve() == output.resolve():
        raise ValueError('Choose a separate output archive.')
    with tempfile.TemporaryDirectory(prefix='chemlens-bundle-', dir=output.resolve().parent) as temporary:
        workbench = Path(temporary)
        with tarfile.open(baseline,'r:gz') as archive:
            for entry in archive:
                relative = Path(entry.name)
                if not entry.isfile() or relative.parent.as_posix() != 'workbench':
                    continue
                if relative.suffix in ('.js','.html') and not relative.name.startswith('app-'):
                    (workbench/relative.name).write_bytes(archive.extractfile(entry).read())
        for path in FRONTEND:
            shutil.copyfile(PROJECT/path,workbench/path)
        shutil.copyfile(PROJECT/'index.html',workbench/'index.html')
        bundle = subprocess.check_output(['node',str(PROJECT/'scripts/build-node28-workbench.mjs'),str(workbench)],text=True).strip()
        api = workbench/'api.mjs'
        subprocess.run(['node',str(PROJECT/'scripts/build-node28-api.mjs'),str(api)],check=True)
        files = {'workbench/'+name:workbench/name for name in (*FRONTEND,'index.html',bundle)}
        compressed = workbench/(bundle+'.gz')
        compressed.write_bytes(gzip.compress((workbench/bundle).read_bytes(),compresslevel=6,mtime=0))
        files['workbench/'+compressed.name] = compressed
        files.update({'local/'+name:HERE/name for name in RUNTIME})
        files['local/api.mjs'] = api
        extension = workbench / TRANSFER_ZIP
        package_transfer_tool(extension, CAMPUS_URL)
        files['assets/' + TRANSFER_ZIP] = extension
        with tarfile.open(baseline,'r:gz') as archive, tarfile.open(output,'w:gz',compresslevel=3) as release:
            for entry in archive:
                if entry.name not in files:
                    release.addfile(entry,archive.extractfile(entry))
            for name, path in files.items():
                replace(release,name,path)
    print(f'{bundle} · {len(files)} updated files')


if __name__ == '__main__':
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument('baseline', type=Path)
    cli.add_argument('output', type=Path)
    args = cli.parse_args()
    build(args.baseline,args.output)
