# Mesa de empaque — integración propuesta

Acceso en /empaque (menú de ventas, escritorio y móvil).
- Lee ventas pendientes/enviadas y líneas desde Supabase cada 15 segundos. No crea ventas ni modifica estados o inventario.
- Por número exacto de guía, comprueba Boxful mediante GET /tracking/{shipmentNumber}. Si no coincide nombre, cobro, estado de creación o número exacto, bloquea.
- Las tallas se obtienen del nombre histórico del producto/catálogo/base; si no son inequívocas, bloquea. Los artículos no vestibles de talla única se manejan explícitamente.
- La confirmación por unidad se guarda en packing_checks; si cambia un pedido, se invalida la revisión. Las actualizaciones concurrentes usan versión optimista.
- El empaque tiene estado independiente de la entrega, no llama create_sale_multi ni update_sale_status.
- Operación privada: Supabase Auth (cuentas de empleados creadas individualmente), allowlist de correos y un token de usuario de Supabase, validado en cada consulta. No incluir credenciales en repositorio.
- Boxful tracking público no devuelve contenido de paquete; la contabilidad es la fuente de las líneas. Una guía creada pero aún no registrada no se mostrará hasta que se registre. Para detectar guías huérfanas automáticamente será necesario habilitar la API autenticada/webhooks de Boxful y verificar su esquema y eventos.
- Requiere aplicar packing_migration.sql y packing_owner_policy.sql con el UUID real del propietario y configurar PACKING_ALLOWED_EMAILS en Vercel para entorno de prueba. No cambiar reglas existentes de ventas/inventario. Revisar los permisos existentes del sistema contable por separado antes de habilitar acceso a empleados.
- No hacer push a main hasta probar en preview con base de prueba y confirmar exactamente las variables y permisos. Activar usuarios antes de publicar.

- El acceso por correo requiere habilitar la URL exacta de retorno /empaque en Supabase Auth.
