import { db } from "../../../db";
import { organizations } from "../../../db/schema";
import { requireOrgAdmin, orgFilter } from "../../../utils/tenant";
import { isNull, and } from "drizzle-orm";

export default defineEventHandler(async (event) => {
  const { organizationId: orgId } = await requireOrgAdmin(event);

  const list = await db
    .select()
    .from(organizations)
    .where(and(isNull(organizations.deletedAt), orgFilter(orgId, organizations.id)));

  return { success: true, data: list };
});
