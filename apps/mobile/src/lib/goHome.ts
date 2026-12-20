import { router } from 'expo-router';

/**
 * Vuelve al mapa principal quitando las pantallas de encima.
 * Fase 8: antes se usaba `router.replace('/')`, que dejaba la pantalla de
 * inicio vieja debajo y apilaba otra nueva: cada viaje dejaba un mapa WebGL
 * más vivo (y pintando) en segundo plano.
 */
export function goHome(): void {
  if (router.canDismiss()) router.dismissAll();
  else router.replace('/');
}
