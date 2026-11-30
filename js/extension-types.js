import { game } from './gstate.js';

// Some objclass columns live in separate, native-only tables. A module type
// inherits those columns, but still has its own otyp for identity tests.
export function objectFieldIndex(otyp) {
    const types = game.extensions?.objects;
    if (!types?.length || otyp < types[0].otyp) return otyp;
    return types[otyp - types[0].otyp]?.mod_like ?? otyp;
}
