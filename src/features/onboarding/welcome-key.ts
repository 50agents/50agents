// "Welcome done" in this tab, per workspace (auth, 13 Nov): a second workspace made or opened in the same tab gets its own
// welcome. Shared by the Home block, the app's start check and the welcome itself.
export const welcomeKey = (workspace?: string) => `onboarding-welcome-done:${workspace ?? ""}`
export const welcomeDoneHere = (workspace?: string) => { try { return sessionStorage.getItem(welcomeKey(workspace)) === "1" } catch { return false } }
