import { publicEnv } from "@/config/env";

/** The bot that carries the pieces of share links. */
export const shareBot = () => publicEnv.NEXT_PUBLIC_SHARE_BOT;

/** Library meta: this account has opened its chat with the bot. */
export const BOT_STARTED = "shareBotStarted";
