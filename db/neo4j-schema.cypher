// DHAARI V3 Neo4j Relationship Graph Schema
// Constraints
CREATE CONSTRAINT student_id IF NOT EXISTS FOR (s:Student) REQUIRE s.id IS UNIQUE;
CREATE CONSTRAINT faculty_id IF NOT EXISTS FOR (f:Faculty) REQUIRE f.id IS UNIQUE;
CREATE CONSTRAINT org_id IF NOT EXISTS FOR (o:Organisation) REQUIRE o.id IS UNIQUE;
CREATE CONSTRAINT skill_id IF NOT EXISTS FOR (sk:Skill) REQUIRE sk.id IS UNIQUE;
CREATE CONSTRAINT career_code IF NOT EXISTS FOR (c:Career) REQUIRE c.code IS UNIQUE;
CREATE CONSTRAINT scheme_id IF NOT EXISTS FOR (sc:Scheme) REQUIRE sc.id IS UNIQUE;

// Core Relationships:
// (s:Student)-[:STUDIES_AT]->(o:Organisation)
// (f:Faculty)-[:WORKS_AT]->(o:Organisation)
// (f:Faculty)-[:VERIFIED_BY]->(admin:Admin)
// (f:Faculty)-[:QUALIFIED_WITH]->(deg:Qualification)
// (f:Faculty)-[:MENTORS {status, conditionType}]->(s:Student)
// (s:Student)-[:HAS_SKILL]->(sk:Skill)
// (c:Career)-[:REQUIRES_SKILL]->(sk:Skill)
// (s:Student)-[:ELIGIBLE_FOR]->(sc:Scheme)
// (o:Organisation)-[:OFFERS]->(sc:Scheme)
