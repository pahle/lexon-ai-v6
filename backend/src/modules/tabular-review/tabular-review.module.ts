import { Module } from '@nestjs/common';

/** F13 feature module. Controllers and concrete providers are wired in later
 * tasks; keeping the module explicit now establishes the API/worker ownership
 * boundary before implementation grows. */
@Module({
  imports: [],
  controllers: [],
  providers: [],
  exports: [],
})
export class TabularReviewModule {}
