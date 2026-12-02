const { createClient } = require('@supabase/supabase-js');
const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);
async function run() {
    const { data: usersData } = await supabase.auth.admin.listUsers();
    const adminUser = usersData.users.find(u => u.email === 'zivicnexus@gmail.com');
    await supabase.auth.admin.updateUserById(adminUser.id, { password: '1A@vrockpokey' });
    console.log('Password synced');
}
run();
