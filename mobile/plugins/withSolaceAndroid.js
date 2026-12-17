const { withAndroidManifest, withAppBuildGradle, withDangerousMod } = require('expo/config-plugins');
const fs = require('node:fs');
const path = require('node:path');
module.exports = (config, { preview = false } = {}) => {
  config = withAndroidManifest(config, c => {
    const app = c.modResults.manifest.application[0].$;
    app['android:allowBackup'] = 'false';
    app['android:usesCleartextTraffic'] = 'false';
    app['android:networkSecurityConfig'] = '@xml/solace_network_security';
    app['android:icon'] = '@drawable/solace_icon';
    app['android:roundIcon'] = '@drawable/solace_icon';
    return c;
  });
  config = withAppBuildGradle(config, c => {
    if (process.platform === 'win32' && !c.modResults.contents.includes('SOLACE_WINDOWS_OBJECT_PATH')) {
      if (!/defaultConfig\s*\{/.test(c.modResults.contents)) throw new Error('Android defaultConfig was not found.');
      c.modResults.contents = c.modResults.contents.replace(/defaultConfig\s*\{/, `$&
        // SOLACE_WINDOWS_OBJECT_PATH: hash deep C++ object paths for Ninja.
        externalNativeBuild { cmake { arguments "-DCMAKE_OBJECT_PATH_MAX=240" } }
`);
    }
    return c;
  });
  return withDangerousMod(config, ['android', async c => {
    const res = path.join(c.modRequest.platformProjectRoot, 'app/src/main/res');
    fs.mkdirSync(path.join(res, 'xml'), { recursive: true });
    fs.mkdirSync(path.join(res, 'drawable'), { recursive: true });
    fs.writeFileSync(path.join(res, 'xml/solace_network_security.xml'), `<?xml version="1.0" encoding="utf-8"?>
<network-security-config><base-config cleartextTrafficPermitted="false"><trust-anchors><certificates src="system"/></trust-anchors></base-config>${preview ? '<domain-config cleartextTrafficPermitted="true"><domain includeSubdomains="false">10.0.2.2</domain><domain includeSubdomains="false">127.0.0.1</domain><domain includeSubdomains="false">localhost</domain></domain-config>' : ''}</network-security-config>`);
    fs.writeFileSync(path.join(res, 'drawable/solace_icon.xml'), `<?xml version="1.0" encoding="utf-8"?>
<vector xmlns:android="http://schemas.android.com/apk/res/android" android:width="108dp" android:height="108dp" android:viewportWidth="108" android:viewportHeight="108">
<path android:fillColor="#100D17" android:pathData="M0,0h108v108h-108z"/>
<path android:fillColor="#DDA7B7" android:pathData="M54,23L79,32L79,51Q79,73 54,86Q29,73 29,51L29,32Z"/>
<path android:fillColor="#291A2B" android:pathData="M54,67L41,54C30,41 47,34 54,45C61,34 78,41 67,54Z"/>
</vector>`);
    return c;
  }]);
};
