import { memo } from 'react';
import { useSettings } from '../../stores/settingsStore';
import Button from '../../ui/Button';
import IconButton from '../../ui/IconButton';

/** Botón 2D ↔ 3D. Muestra la vista a la que se pasa al tocarlo. `round`: versión flotante con icono. */
function ViewToggle({ round = false }: { round?: boolean }) {
  const view = useSettings((s) => s.view);
  const toggle = useSettings((s) => s.toggleView);
  const next = view === '3d' ? '2D' : '3D';
  if (round) {
    return <IconButton icon="cube" caption={next} accessibilityLabel={`Cambiar a vista ${next}`} onPress={toggle} />;
  }
  return <Button label={next} accessibilityLabel={`Cambiar a vista ${next}`} onPress={toggle} style={{ minWidth: 64 }} />;
}

export default memo(ViewToggle);
