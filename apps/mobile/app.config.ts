import type { ConfigContext, ExpoConfig } from 'expo/config';

/**
 * Extiende app.json. EXPO_BASE_URL lo pone el workflow de GitHub Pages
 * (p. ej. "/SemApp") para que la web funcione dentro de /<repo>/.
 */
export default ({ config }: ConfigContext): ExpoConfig => {
  const baseUrl = process.env.EXPO_BASE_URL?.trim();
  return {
    ...(config as ExpoConfig),
    experiments: {
      ...config.experiments,
      ...(baseUrl ? { baseUrl } : {}),
    },
  };
};
