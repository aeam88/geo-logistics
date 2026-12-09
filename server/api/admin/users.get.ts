import { db } from "../../db";
import { user } from "../../db/schema";
import { requireOrgAdmin, orgFilter } from "../../utils/tenant";
import { eq, isNull, or, and } from "drizzle-orm";

export default defineEventHandler(async (event) => {
  const { organizationId: orgId } = await requireOrgAdmin(event);

  // Usuarios de la propia organización + usuarios sin organización (huérfanos:
  // aún no pertenecen a ningún tenant, no filtran datos de nadie y el admin
  // necesita verlos para poder asignarlos). Nunca se devuelven usuarios de
  // otra empresa.
  const scope = orgId
    ? or(eq(user.organizationId, orgId), isNull(user.organizationId))
    : and(orgFilter(orgId, user.organizationId));

  const usersList = await db
    .select({
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      createdAt: user.createdAt,
    })
    .from(user)
    .where(scope);

  return {
    success: true,
    data: usersList.map((u) => ({
      ...u,
      role: u.role || "driver",
    })),
  };
});
