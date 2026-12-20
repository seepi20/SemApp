// Metro: deja importar los tipos y reglas compartidos con el backend
// (G:\SemApp\packages\shared) como '@semapp/shared'.
const path = require('path');
const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);
const shared = path.resolve(__dirname, '../../packages/shared');

config.watchFolders = [...(config.watchFolders ?? []), shared];
// Lo que el código compartido importe (p. ej. @babel/runtime) se busca en la app.
config.resolver.nodeModulesPaths = [...(config.resolver.nodeModulesPaths ?? []), path.resolve(__dirname, 'node_modules')];

const upstream = config.resolver.resolveRequest;
config.resolver.resolveRequest = (context, moduleName, platform) => {
  if (moduleName === '@semapp/shared') {
    return { type: 'sourceFile', filePath: path.join(shared, 'src/index.ts') };
  }
  return upstream ? upstream(context, moduleName, platform) : context.resolveRequest(context, moduleName, platform);
};

module.exports = config;
