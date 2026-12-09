import { db } from "../../db";
import { vehicles } from "../../db/schema";
import { requireOrgDispatcher, orgFilter } from "../../utils/tenant";
import { isNull, and } from "drizzle-orm";

export default defineEventHandler(async (event) => {
  const { organizationId: orgId } = await requireOrgDispatcher(event);

  const list = await db
    .select()
    .from(vehicles)
    .where(and(isNull(vehicles.deletedAt), orgFilter(orgId, vehicles.organizationId)));

  return { success: true, data: list };
});
