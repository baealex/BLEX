export type EscapeAction = 'close' | 'clear' | 'hold' | 'none';

type EscapeKey = Pick<KeyboardEvent, 'isComposing' | 'keyCode' | 'repeat'>;

const imeProcessKeyCode = 229;

export function escapeAction(key: EscapeKey, panelOpen: boolean, hasText: boolean): EscapeAction {
    if (key.isComposing || key.keyCode === imeProcessKeyCode) return 'hold';
    if (panelOpen) return 'close';
    if (!hasText) return 'none';
    return key.repeat ? 'hold' : 'clear';
}
