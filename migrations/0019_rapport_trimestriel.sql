-- Rapport trimestriel : un document PDF qui porte le trimestre qu'il couvre, au format « AAAA-Tn » (2026-T3).
-- NULL = un document ordinaire. Un seul rapport par viewer et par trimestre : le dépôt d'un second remplace le premier (route de dépôt).
ALTER TABLE document ADD COLUMN trimestre TEXT;
CREATE INDEX idx_document_trimestre ON document(viewer_id, trimestre);
