const { createClient } = require('@supabase/supabase-js');
const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);
async function run() {
    const email = 'zivicnexus@gmail.com';
    const password = process.env.MASTER_ADMIN_PASSWORD;

    // Create user
    let { data, error } = await supabase.auth.admin.createUser({
        email,
        password,
        email_confirm: true,
        user_metadata: { full_name: 'Master Admin' }
    });

    if (error && error.message.includes('already exists')) {
        console.log('User already exists. Updating password...');
        // Find user
        const { data: users } = await supabase.auth.admin.listUsers();
        const u = users.users.find(x => x.email === email);
        if (u) {
            data = await supabase.auth.admin.updateUserById(u.id, { password });
        }
    } else if (error) {
        console.error('Error creating user:', error);
        return;
    }

    const userId = data.user.id;
    console.log('Master admin ID:', userId);

    // Make sure role is admin
    await supabase.from('user_roles').upsert({ user_id: userId, role: 'admin' });

    // Ensure profile is active
    await supabase.from('user_profiles').update({ is_active: true, is_email_verified: true }).eq('id', userId);
    console.log('Done');
}
run();
