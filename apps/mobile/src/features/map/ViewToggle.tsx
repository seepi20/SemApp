import { memo } from 'react';
import { useSettings } from '../../stores/settingsStore';
import Button from '../../ui/Button';

/** Botón grande 2D ↔ 3D. Muestra la vista a la que se pasa al tocarlo. */
function ViewToggle() {
  const view = useSettings((s) => s.view);
  const toggle = useSettings((s) => s.toggleView);
  const next = view === '3d' ? '2D' : '3D';
  return <Button label={next} accessibilityLabel={`Cambiar a vista ${next}`} onPress={toggle} style={{ minWidth: 64 }} />;
}

export default memo(ViewToggle);
