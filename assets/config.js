/* Adresse du projet Supabase et clé publique (« anon »). Cette clé est faite pour être publique :
   sans connexion, la base ne renvoie rien (règles RLS). Ne jamais mettre ici la clé service_role. */
window.COCKPIT_CONFIG = {
  url: "https://piuqaqjdegkwwhlwputf.supabase.co",
  cle: "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InBpdXFhcWpkZWdrd3dobHdwdXRmIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTM2MDI3MDYsImV4cCI6MjEwOTE3ODcwNn0.QQ8MiknDSbqvgK-UyC19UqbwtRqhqqdY3HusxG9B-UI",
  // Appli du club Harnes (projet Supabase à part) : clé publique, seulement pour lire la base LNV (joueurs_lnv, equipes_lnv)
  appliClub: { url: "https://xuqnajwjigknnrwtmwmw.supabase.co", cle: "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Inh1cW5handqaWdrbm5yd3Rtd213Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTMwNDM3NDIsImV4cCI6MjEwODYxOTc0Mn0.2aoXG_ZH4Pr_ePQlNKJziJDy3cKhd72zUBDzAdRJn08" }
};
