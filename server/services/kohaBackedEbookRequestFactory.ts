import type { AppConfig } from "../config.js";
import type { KohaClient } from "../koha/KohaClient.js";
import { KohaDigitalCirculationClient } from "../koha/KohaDigitalCirculationClient.js";
import type { SafePatronUser } from "../koha/kohaTypes.js";
import {
  createPrismaRequestShadowRepository,
  prismaEbookMappingResolver,
} from "../repositories/kohaBackedEbookRequestRepository.js";
import {
  KohaBackedEbookRequestService,
  type SafeRequestLogger,
} from "./kohaBackedEbookRequestService.js";

const consoleLogger: SafeRequestLogger = {
  info: (event, fields) => console.info(event, fields),
};

export function createKohaBackedEbookRequestServiceFactory(input: {
  config: AppConfig;
  koha: KohaClient;
  logger?: SafeRequestLogger;
}) {
  let plugin: KohaDigitalCirculationClient | undefined;
  return (authenticatedPatron: SafePatronUser) => {
    plugin ??= new KohaDigitalCirculationClient(input.config, input.koha);
    return new KohaBackedEbookRequestService({
      enabled: input.config.digitalCirculationPluginRequestsEnabled,
      plugin,
      mappingResolver: prismaEbookMappingResolver,
      localRequests: createPrismaRequestShadowRepository(authenticatedPatron),
      logger: input.logger ?? consoleLogger,
    });
  };
}
