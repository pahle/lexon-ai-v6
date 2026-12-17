import { randomUUID } from 'node:crypto';
import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import {
  AccountRoute,
  currentVerifiedIdentity,
} from '../identity-access/index.js';
import { IdentityError } from '../identity-access/index.js';
import {
  wordChatRunRequestSchema,
  type WordChatRunResponse,
} from '@lexon/contracts';
import { ChatService } from '../chat/chat.service.js';
import { RunAuthorizationService } from '../identity-access/index.js';

/**
 * F19 POST /api/word-addin/chat (spec §4.4): the typed input adapter for
 * word_chat runs. Bearer-only; composes the exact chat-service create/send
 * seam rather than weakening cookie-oriented web mutations. The word
 * context travels in the service-internal options channel — never in the
 * strict client schema, so the cookie surface cannot smuggle it.
 */
@Controller('word-addin')
export class AddinChatController {
  constructor(
    private readonly chats: ChatService,
    private readonly authorization: RunAuthorizationService,
  ) {}

  @Post('chat')
  @AccountRoute()
  @HttpCode(201)
  async run(@Body() body: unknown): Promise<WordChatRunResponse> {
    const identity = currentVerifiedIdentity();
    if (identity.channel !== 'bearer')
      throw new IdentityError('AUTH_REQUIRED', 401);
    const parsed = wordChatRunRequestSchema.safeParse(body);
    if (!parsed.success) throw new IdentityError('VALIDATION_ERROR', 400);
    const wordContext = {
      selection: parsed.data.context.selection,
      neighboringContext: parsed.data.context.neighboringContext,
      documentFingerprint: parsed.data.context.documentFingerprint,
    };
    const effort = parsed.data.reasoning ?? 'high';
    const result = await this.authorization.withActor(
      identity,
      async (actor) =>
        parsed.data.chatId
          ? await this.chats.send(
              actor,
              parsed.data.chatId,
              {
                userMessageId: parsed.data.userMessageId,
                parentMessageId: parsed.data.parentMessageId ?? null,
                text: parsed.data.message,
                effort,
              },
              { wordContext },
            )
          : await this.chats.create(
              actor,
              {
                chatId: randomUUID(),
                userMessageId: parsed.data.userMessageId,
                requestId: parsed.data.requestId,
                text: parsed.data.message,
                effort,
              },
              { wordContext },
            ),
    );
    return { chatId: result.chatId, runId: result.runId };
  }
}
