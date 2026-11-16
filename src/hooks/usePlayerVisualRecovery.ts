import { useEffect, useRef, useState } from 'react';
import { AppState, type AppStateStatus } from 'react-native';

// Refresh native visuals once after returning from the background. If another
// screen is open, defer the refresh until PlayerScreen becomes visible.
export function usePlayerVisualRecovery(isFocused: boolean) {
    const [revision, setRevision] = useState(0);
    const previousState = useRef(AppState.currentState);
    const pending = useRef(false);

    useEffect(() => {
        const updateState = (state: AppStateStatus) => {
            if (state === 'active' && previousState.current !== 'active') {
                pending.current = true;
            }
            previousState.current = state;
            if (isFocused && state === 'active' && pending.current) {
                pending.current = false;
                setRevision(value => value + 1);
            }
        };
        const subscription = AppState.addEventListener('change', updateState);
        // Catch a foreground transition that happened before this listener was installed.
        updateState(AppState.currentState);
        return () => subscription.remove();
    }, [isFocused]);

    return revision;
}
