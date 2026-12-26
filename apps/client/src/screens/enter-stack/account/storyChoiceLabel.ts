/**
 * Whose @name a story choice carries: a story pulled from the server under the server account shows
 * that account's name on the server; a local one shows this device's username. Empty when neither
 * is known, so the choice simply reads by its title alone.
 */
export function storyOwnerName(args: {
  storyUserId: string | null;
  serverIdUser: string | null;
  serverUserName: string | null;
  localUsername: string | null;
}): string {
  if (args.storyUserId && args.serverIdUser && args.storyUserId === args.serverIdUser) {
    return args.serverUserName ?? '';
  }
  return args.localUsername ?? args.serverUserName ?? '';
}
