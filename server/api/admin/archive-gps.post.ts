import { requireOrgAdmin } from "../../utils/tenant";
import { logAudit } from "../../utils/audit";
import { archiveOldHistory, countOldRecords } from "../../utils/gpsArchive";

export default defineEventHandler(async (event) => {
  const { session, organizationId: orgId } = await requireOrgAdmin(event);

  const query = getQuery(event);

  if (query.action === "count") {
    const count = await countOldRecords(orgId);
    return { success: true, data: { oldRecords: count, daysToKeep: 90 } };
  }

  const result = await archiveOldHistory(orgId);

  await logAudit(event, {
    organizationId: orgId,
    userId: session.userId,
    action: "archive",
    entityType: "location_history",
    detail: { archived: result.archived, remaining: result.remaining },
  });

  return {
    success: true,
    message: `Archived ${result.archived} records. ${result.remaining} remaining in DB.`,
    data: result,
  };
});
