-- Recette gérant, lot 5 : la répartition par classe d'actifs est conservée à chaque arrêté, pour que le rapport d'un trimestre
-- montre celle de ce trimestre et jamais celle d'aujourd'hui. Les lignes ne gardent que leur dernière valeur.
CREATE TABLE repartition_arretee (
  portefeuille_id TEXT NOT NULL REFERENCES portefeuille(id) ON DELETE CASCADE,
  date TEXT NOT NULL, classe TEXT NOT NULL, montant_cents INTEGER NOT NULL,
  PRIMARY KEY (portefeuille_id, date, classe)
);

-- La répartition actuelle devient le premier instantané de chaque portefeuille, à la date de son dernier arrêté de ligne.
INSERT INTO repartition_arretee (portefeuille_id, date, classe, montant_cents)
  SELECT e.portefeuille_id, m.date, l.classe, SUM(l.valorisation_cents)
    FROM ligne l
    JOIN enveloppe e ON e.id = l.enveloppe_id
    JOIN (SELECT e2.portefeuille_id AS pf, MAX(l2.arrete_le) AS date
            FROM ligne l2 JOIN enveloppe e2 ON e2.id = l2.enveloppe_id GROUP BY e2.portefeuille_id) m ON m.pf = e.portefeuille_id
   GROUP BY e.portefeuille_id, m.date, l.classe;
