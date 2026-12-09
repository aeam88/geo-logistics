import { db } from "../../db";
import { clients } from "../../db/schema";
import { requireOrgDispatcher, orgFilter } from "../../utils/tenant";
import { isNull, and } from "drizzle-orm";

export default defineEventHandler(async (event) => {
  const { organizationId: orgId } = await requireOrgDispatcher(event);

  const list = await db
    .select()
    .from(clients)
    .where(and(isNull(clients.deletedAt), orgFilter(orgId, clients.organizationId)));

  return { success: true, data: list };
});
