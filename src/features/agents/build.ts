// Whether a plan is a build in progress (Chief's build mode, D201): pure, so the widget's useBuild and a test share it.
type PlanState = { status: "open" | "built" | "dropped"; agent: { status: string } | null; planning?: { state: string } | null }
/** True while the plan waits for its Build tap or its agent is being built; false once live, when it was replaced, or
 *  when its planning failed (C10, 20 Nov: "Captain is building" stayed on a plan that could not be made). */
export const isBuild = (d: PlanState | undefined): boolean => !!d && d.planning?.state !== "failed" && (d.status === "open" || (d.status === "built" && d.agent?.status === "building"))
