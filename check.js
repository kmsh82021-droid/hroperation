const { createClient } = require('@supabase/supabase-js');
const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);
async function run() {
    const { data, error } = await supabase.rpc('execute_sql', { sql: 'select count(*) from pg_policies where tablename = \'user_profiles\';' });
    console.log(data, error);
}
run();
