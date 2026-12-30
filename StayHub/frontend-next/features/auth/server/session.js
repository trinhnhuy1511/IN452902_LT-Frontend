import { cookies } from "next/headers";
import { getCurrentUser } from "../api/auth.api.js";
import { AUTH_COOKIE_NAME } from "../model/auth-session.js";
import { toApiError } from "../../shared/api/to-api-error.js";

export async function requireCurrentUser(allowedRoles) {
  const cookieStore = await cookies();
  const token = cookieStore.get(AUTH_COOKIE_NAME)?.value;
  if (!token) {
    throw toApiError(new Error("Vui lòng đăng nhập để tiếp tục."));
  }

  const user = await getCurrentUser(token);
  if (allowedRoles && !allowedRoles.includes(user.role)) {
    const error = new Error("Bạn không có quyền thực hiện thao tác này.");
    error.status = 403;
    throw toApiError(error);
  }
  return { token, user };
}
