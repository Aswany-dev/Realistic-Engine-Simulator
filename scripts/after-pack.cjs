const path = require('node:path');

exports.default = async function afterPack(context) {
  const deltaCli = require(path.resolve(__dirname, '../dist-electron/delta-cli.cjs'));
  const version = context.packager.appInfo.version;
  const outputPath = path.join(context.appOutDir, 'resources', 'app-manifest.json');
  const manifest = await deltaCli.writeAppManifest(context.appOutDir, version, outputPath);
  console.log(
    `[afterPack] Generated resources/app-manifest.json for v${manifest.version} (${manifest.files.length} files)`
  );
};
