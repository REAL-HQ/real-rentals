
export const supabaseAdmin = { from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null }) }) }) }) };
export const supabase = supabaseAdmin;
export default supabaseAdmin;
