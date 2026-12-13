// Ancestry feat pools (BUILD-017). Contract stub: the signature is fixed, the body not implemented.
import type { State } from "./state.ts";

/** Whether feat `featId` carries a trait of `state.featPoolTraits`. */
export const inFeatPool: (featId: string, state: State) => boolean = () => {
  throw new Error("not implemented");
};
