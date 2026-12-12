import { ChatApp } from "@/components/chat/ChatApp";
import { configuredModels } from "@/lib/llm";

export default function Home() {
  return <ChatApp models={configuredModels()} />;
}
