import { supabase } from './supabase'

export async function saveDisplayName(userId, name) {
  const { data, error } = await supabase.from('profiles').update({ display_name: name })
    .eq('id', userId).select('role, display_name').single()
  if (error) throw error
  return { ...data, id: userId }
}
