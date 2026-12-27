import type { AccountPlan } from '@keres/shared';
import { useEffect, useState } from 'react';
import type { ServerSelect } from '@/src/db/schemas/servers';
import { userApiService } from '@/src/services/api/UserApiService';

/**
 * The plan of the server selected in the post editor, asked from that server before the form is
 * filled against it. Only this hook's state changes when the server changes: the title, body and
 * staged images are owned by the screen and keep their values, so switching servers re-reads the
 * plan (and the story choices) without remounting or clearing what was typed. Another server's
 * answer is never shown for the selected one: until its own lands, there is no plan to show.
 */
export function useNewsPostPlan(server: ServerSelect | null): {
  plan: AccountPlan | null;
  loaded: boolean;
} {
  const [state, setState] = useState<{
    serverId: string | null;
    plan: AccountPlan | null;
    loaded: boolean;
  }>({ serverId: null, plan: null, loaded: false });
  const serverId = server?.id;

  useEffect(() => {
    if (!server) return;
    let alive = true;
    userApiService
      .getOwnPlan(server)
      .then((next) => {
        if (alive) setState({ serverId: server.id, plan: next, loaded: true });
      })
      .catch(() => {
        // Older or unreachable server: no plan to show, and the server still enforces its own.
        if (alive) setState({ serverId: server.id, plan: null, loaded: true });
      });
    return () => {
      alive = false;
    };
    // Re-ask only when the server itself changes, not on every object the screen rebuilds.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [serverId]);

  const current = server && state.serverId === server.id ? state : null;
  return { plan: current?.plan ?? null, loaded: current?.loaded ?? false };
}
