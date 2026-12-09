import { z } from "zod";
import { db } from "../../../db";
import { invitations } from "../../../db/schema";
import { sanitizeZodError } from "../../../utils/guards";
import { requireOrgAdmin } from "../../../utils/tenant";
import { logAudit } from "../../../utils/audit";

const inviteSchema = z.object({
  email: z.string().email("Valid email is required"),
  role: z.enum(["admin", "dispatcher", "driver", "viewer", "fleet_manager"]),
  organizationId: z.string().min(1),
});

export default defineEventHandler(async (event) => {
  const body = await readBody(event);
  const { session, organizationId: orgId } = await requireOrgAdmin(event);

  const parseResult = inviteSchema.safeParse(body);
  if (!parseResult.success) {
    const sanitized = sanitizeZodError(parseResult.error);
    throw createError({ statusCode: 400, statusMessage: sanitized.message, data: sanitized.details });
  }

  const { email, role } = parseResult.data;

  // La invitación siempre es a la organización del admin que la crea:
  // nunca se puede invitar gente a una empresa ajena.
  if (!orgId || parseResult.data.organizationId !== orgId) {
    throw createError({
      statusCode: 403,
      statusMessage: "Forbidden: cannot invite users to another organization",
    });
  }
  const organizationId = orgId;

  const existingInvite = await db.query.invitations.findFirst({
    where: (i, { eq, and, isNull }) =>
      and(
        eq(i.email, email),
        eq(i.organizationId, organizationId),
        isNull(i.acceptedAt)
      ),
  });

  if (existingInvite) {
    throw createError({ statusCode: 409, statusMessage: "Invitation already pending for this email" });
  }

  const id = crypto.randomUUID();
  const token = crypto.randomUUID();
  const expiresAt = new Date();
  expiresAt.setDate(expiresAt.getDate() + 7);

  await db.insert(invitations).values({
    id,
    organizationId,
    email,
    role,
    token,
    invitedBy: session.userId,
    expiresAt,
    createdAt: new Date(),
  });

  await logAudit(event, {
    organizationId,
    userId: session.userId,
    action: "create",
    entityType: "invitation",
    entityId: id,
    detail: { email, role },
  });


  return {
    success: true,
    data: { invitationId: id, token },
    message: "Invitation created. Share the token with the user.",
  };
});
