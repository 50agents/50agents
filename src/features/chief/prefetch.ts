// P148: opening a chat waited on GET /api/chief/threads/:id, which asks viaSocket for the thread's history every time (0.5 to
// 1.3 s on live, 30 Nov) and showed "Opening the chat…" meanwhile. Where a person is about to open a chat (a pointer on a Past
// chats row, Home's thread line), its history is fetched ahead into the same cache the chat reads (`useApi`'s key is the path).
import { api, queryClient } from "@/lib/api"

export const chatPath = (id: string) => `chief/threads/${id}`
export function prefetchChat(id: string) {
  void queryClient.prefetchQuery({ queryKey: [chatPath(id)], queryFn: () => api(chatPath(id)), staleTime: 30_000 }).catch(() => {})
}
