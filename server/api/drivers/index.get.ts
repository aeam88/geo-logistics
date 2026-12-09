import { db } from "../../db";
import { drivers, vehicles } from "../../db/schema";
import { requireOrgDispatcher, orgFilter } from "../../utils/tenant";
import { isNull, eq, and } from "drizzle-orm";

export default defineEventHandler(async (event) => {
  const { organizationId: orgId } = await requireOrgDispatcher(event);

  const list = await db
    .select({
      id: drivers.id,
      vehiclePlate: drivers.vehiclePlate,
      status: drivers.status,
      currentLat: drivers.currentLat,
      currentLng: drivers.currentLng,
      vehicleType: vehicles.type,
    })
    .from(drivers)
    .leftJoin(vehicles, eq(drivers.vehicleId, vehicles.id))
    .where(and(isNull(drivers.deletedAt), orgFilter(orgId, drivers.organizationId)))
    .all();

  return { success: true, data: list };
});
