// 自社専用版には顧客台帳が無いので、この口は閉じておく。
export async function handleBoardGoals(_request: Request, _env: unknown): Promise<Response> {
  return new Response("Not Found", { status: 404 });
}
