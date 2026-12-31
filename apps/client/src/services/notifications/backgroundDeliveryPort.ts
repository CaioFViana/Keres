/**
 * How a suspended app still gets checked periodically (ADR-01/04). The port is the seam the
 * lifecycle coordinator drives; platforms without a background scheduler get the no-op below,
 * which also makes the coordinator leave their sockets alone — on web and desktop the socket
 * itself is the delivery path while the process lives, and hiding the tab must not create the
 * offline window push would then have to cover.
 */
export interface BackgroundDeliveryPort {
  /** Whether this platform can run a periodic background check at all. */
  isAvailable(): boolean;
  /** Arms the periodic check at (at least) `intervalMinutes`; re-arming replaces the old timer. */
  register(intervalMinutes: number): Promise<void>;
  /** Disarms the periodic check. Safe when nothing is armed. */
  cancel(): Promise<void>;
  /**
   * Optional: run one check right now, while the process is still warm from backgrounding.
   * The periodic registration covers a killed process later; this covers the first minutes
   * without waiting out WorkManager's floor. Absent where no warm process can be assumed.
   */
  runNowOnBackground?: () => Promise<void>;
}

/** The web/desktop delivery: no scheduler exists, so registration is a recorded no-op. */
export class NoopBackgroundDelivery implements BackgroundDeliveryPort {
  isAvailable(): boolean {
    return false;
  }

  async register(): Promise<void> {}

  async cancel(): Promise<void> {}
}
