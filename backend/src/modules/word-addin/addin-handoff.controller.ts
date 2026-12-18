import { Body, Controller, Post } from '@nestjs/common';
import { AddinHandoffService } from './addin-handoff.service.js';
import {
  AccountRoute,
  currentVerifiedIdentity,
} from '../identity-access/index.js';

/**
 * Cookie-only same-origin web endpoint backing the dialog handoff (spec
 * §4.2/§4.10): deliberately absent from the add-in CORS inventory — the
 * browser call comes from the Lexon web app itself. Bearer-channel callers
 * fail uniformly as unauthenticated inside the service.
 */
@Controller('word-addin')
@AccountRoute()
export class AddinHandoffController {
  constructor(private readonly handoff: AddinHandoffService) {}

  @Post('handoff-tickets')
  issue(@Body() input: unknown) {
    return this.handoff.issueTicket(currentVerifiedIdentity(), input);
  }
}
